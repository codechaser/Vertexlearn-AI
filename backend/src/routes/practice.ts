import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { authenticate, allowRoles } from '../middleware/auth';
import { CodingProblem, CodeSubmission } from '../models/Milestone6';
import { Enrollment } from '../models/Enrollment';
import { Quiz, QuizAttempt } from '../models/Learning';
import { env } from '../config/env';
import { asyncHandler, HttpError, ok } from '../utils/http';
import { recordLearningActivity } from '../services/learnerSignals';
import { recalculateTopicMastery } from '../services/topicMastery';

const router = Router();
const submitLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: req => req.user!.id });
const languageIds: Record<string, number> = { javascript: 63, python: 71, cpp: 54, java: 62 };
const normalized = (s: string) => s.replace(/\r\n/g, '\n').trimEnd();

async function execute(sourceCode: string, language: string, input: string) {
  if (!env.CODE_RUNNER_URL) throw new HttpError(503, 'Code execution is not configured. Please try again later.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.CODE_RUNNER_TIMEOUT_MS);
  try {
    const headers = { 'content-type': 'application/json', ...(env.CODE_RUNNER_AUTH_TOKEN ? { 'X-Auth-Token': env.CODE_RUNNER_AUTH_TOKEN } : {}), ...(env.CODE_RUNNER_AUTH_USER ? { 'X-Auth-User': env.CODE_RUNNER_AUTH_USER } : {}) };
    const response = await fetch(`${env.CODE_RUNNER_URL.replace(/\/$/, '')}/submissions?base64_encoded=false&wait=false`, {
      method: 'POST', signal: controller.signal, headers,
      body: JSON.stringify({ source_code: sourceCode, language_id: languageIds[language], stdin: input, cpu_time_limit: 3, wall_time_limit: 5, memory_limit: 128000 }),
    });
    if (!response.ok) throw new Error(`Runner returned ${response.status}`);
    const created = await response.json() as { token?: string; status?: { id?: number; description?: string } };
    if (!created.token) throw new Error('Runner did not return a submission token');
    let body: { status?: { id?: number; description?: string }; stdout?: string | null; time?: string | null; compile_output?: string | null; stderr?: string | null } = {};
    const deadline = Date.now() + env.CODE_RUNNER_TIMEOUT_MS - 250;
    do {
      await new Promise(resolve => setTimeout(resolve, 300));
      const poll = await fetch(`${env.CODE_RUNNER_URL.replace(/\/$/, '')}/submissions/${encodeURIComponent(created.token)}?base64_encoded=false`, { signal: controller.signal, headers: { ...(env.CODE_RUNNER_AUTH_TOKEN ? { 'X-Auth-Token': env.CODE_RUNNER_AUTH_TOKEN } : {}), ...(env.CODE_RUNNER_AUTH_USER ? { 'X-Auth-User': env.CODE_RUNNER_AUTH_USER } : {}) } });
      if (!poll.ok) throw new Error(`Runner polling returned ${poll.status}`);
      body = await poll.json() as typeof body;
      if (body.status?.id && body.status.id > 2) break;
    } while (Date.now() < deadline);
    if (!body.status?.id || body.status.id <= 2) throw new Error('Runner execution timed out before producing a result');
    return { statusId: body.status.id, status: body.status.description || 'Unknown', stdout: body.stdout || '', compileOutput: body.compile_output || '', stderr: body.stderr || '', runtimeMs: body.time ? Math.round(Number(body.time) * 1000) : undefined };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(503, 'The code runner is temporarily unavailable. Your submission was not judged.');
  } finally { clearTimeout(timer); }
}

router.get('/topics', authenticate, asyncHandler(async (req, res) => {
  const { getTopicMastery } = await import('../services/topicMastery');
  const mastery = await getTopicMastery(req.user!.id);
  ok(res, { topics: mastery.map(t => ({ topic: t.topic, attempts: t.attempts, correct: t.correct, accuracy: t.accuracy, status: t.attempts >= 3 && t.accuracy < 60 ? 'Needs revision' : t.accuracy >= 80 ? 'Strong' : 'Developing', recommendation: t.attempts >= 3 && t.accuracy < 60 ? `Review ${t.topic} fundamentals, then retry a beginner question.` : `Keep practicing ${t.topic} to build consistency.` })) });
}));

router.get('/quizzes', authenticate, allowRoles('STUDENT'), asyncHandler(async (req, res) => {
  const enrollments = await Enrollment.find({ student: req.user!.id }).select('course').lean();
  const quizzes = await Quiz.find({ course: { $in: enrollments.map(e => e.course) }, published: true })
    .select('title description course timeLimitMinutes questions.topic questions.difficulty questions.type createdAt')
    .populate('course', 'title').sort({ createdAt: -1 }).lean();
  ok(res, { quizzes: quizzes.map(q => ({ id: q._id, title: q.title, description: q.description, course: q.course, timeLimitMinutes: q.timeLimitMinutes, questionCount: q.questions.length, topics: [...new Set(q.questions.map((x: any) => x.topic || 'General'))], difficulties: [...new Set(q.questions.map((x: any) => x.difficulty || 'Intermediate'))] })) });
}));

router.get('/history', authenticate, allowRoles('STUDENT'), asyncHandler(async (req, res) => {
  const attempts = await QuizAttempt.find({ student: req.user!.id, submittedAt: { $ne: null } }).select('quiz course score pointsEarned totalPoints submittedAt')
    .populate('quiz', 'title').populate('course', 'title').sort({ submittedAt: -1 }).limit(50).lean();
  ok(res, { attempts });
}));

router.get('/', authenticate, allowRoles('STUDENT'), asyncHandler(async (req, res) => {
  const filter: Record<string, unknown> = { published: true };
  if (req.query.topic) filter.topic = String(req.query.topic);
  if (req.query.difficulty) filter.difficulty = String(req.query.difficulty);
  if (req.query.search) filter.$text = { $search: String(req.query.search) };
  const problems = await CodingProblem.find(filter).select('slug title statement topic difficulty languages starterCode visibleTestcases createdAt').sort({ createdAt: -1 }).lean();
  const ids = problems.map(p => p._id);
  const [stats, accepted, totalSubmissions, judgedSubmissions, acceptedSubmissions] = await Promise.all([
    CodeSubmission.aggregate([{ $match: { user: req.user!.id, problem: { $in: ids } } }, { $group: { _id: '$problem', attempts: { $sum: 1 }, solved: { $max: { $cond: [{ $eq: ['$verdict', 'ACCEPTED'] }, 1, 0] } } } }]),
    CodeSubmission.distinct('problem', { user: req.user!.id, verdict: 'ACCEPTED' }),
    CodeSubmission.countDocuments({ user: req.user!.id }),
    CodeSubmission.countDocuments({ user: req.user!.id, verdict: { $ne: 'RUNNER_ERROR' } }),
    CodeSubmission.countDocuments({ user: req.user!.id, verdict: 'ACCEPTED' }),
  ]);
  const statMap = new Map(stats.map(s => [String(s._id), s]));
  ok(res, { problems: problems.map(p => ({ ...p, visibleTestcases: p.visibleTestcases.map((t: any) => ({ input: t.input, expectedOutput: t.expectedOutput })), attempts: statMap.get(String(p._id))?.attempts || 0, solved: !!statMap.get(String(p._id))?.solved })), stats: { solved: accepted.length, submissions: totalSubmissions, judgedSubmissions, correctSubmissions: acceptedSubmissions, incorrectSubmissions: Math.max(0, judgedSubmissions-acceptedSubmissions), accuracy: judgedSubmissions ? Math.round(100*acceptedSubmissions/judgedSubmissions) : 0 } });
}));

router.get('/submissions/mine', authenticate, allowRoles('STUDENT'), asyncHandler(async (req, res) => {
  const submissions = await CodeSubmission.find({ user: req.user!.id }).populate('problem', 'title slug topic difficulty').sort({ submittedAt: -1 }).limit(50).select('-sourceCode').lean();
  ok(res, { submissions });
}));

router.post('/:id/submit', authenticate, allowRoles('STUDENT'), submitLimiter, asyncHandler(async (req, res) => {
  if (!env.CODE_EXECUTION_ENABLED) throw new HttpError(503, 'Code execution is currently disabled. Your coding workspace remains available, but submissions cannot be run.');
  const data = z.object({ language: z.enum(['javascript', 'python', 'cpp', 'java']), sourceCode: z.string().min(1).max(30000) }).parse(req.body);
  const problem = await CodingProblem.findOne({ _id: req.params.id, published: true });
  if (!problem) throw new HttpError(404, 'Problem not found');
  if (!problem.languages.includes(data.language)) throw new HttpError(400, 'This language is not supported for the selected problem');
  if (!env.CODE_RUNNER_URL) throw new HttpError(503, 'Code execution is not configured. Please try again later.');
  const tests = [...problem.visibleTestcases, ...problem.hiddenTestcases];
  let passed = 0, runtimeMs = 0, failure: 'WRONG_ANSWER' | 'RUNTIME_ERROR' | 'COMPILE_ERROR' | 'TIME_LIMIT' = 'WRONG_ANSWER';
  try {
    for (const test of tests) {
      const result = await execute(data.sourceCode, data.language, test.input);
      runtimeMs += result.runtimeMs || 0;
      if (result.statusId !== 3) {
        failure = result.statusId === 6 ? 'COMPILE_ERROR' : result.statusId === 5 ? 'TIME_LIMIT' : 'RUNTIME_ERROR';
        break;
      }
      if (normalized(result.stdout) !== normalized(test.expectedOutput)) { failure = 'WRONG_ANSWER'; break; }
      passed++;
    }
  } catch (error) {
    const submission = await CodeSubmission.create({ user: req.user!.id, problem: problem._id, ...data, verdict: 'RUNNER_ERROR', passed: 0, total: tests.length });
    throw error;
  }
  const verdict = passed === tests.length ? 'ACCEPTED' : failure;
  const submission = await CodeSubmission.create({ user: req.user!.id, problem: problem._id, ...data, verdict, passed, total: tests.length, runtimeMs });
  await recalculateTopicMastery(req.user!.id);
  if (verdict === 'ACCEPTED') await recordLearningActivity(req.user!.id, 'coding-problem-solved');
  ok(res, { submission: { id: submission._id, verdict, passed, total: tests.length, runtimeMs, visibleResults: problem.visibleTestcases.map((t: any, i: number) => ({ passed: i < passed })) } }, 201);
}));

export default router;
