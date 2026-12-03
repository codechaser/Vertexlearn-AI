import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { app } from './app';
import { env } from './config/env';
import { Assignment, AssignmentSubmission, Quiz, QuizAttempt } from './models/Learning';
import { Course } from './models/Course';
import { Enrollment } from './models/Enrollment';
import { Notification, PlatformActivity } from './models/Community';
import { UserActivityEvent } from './models/LearnerSignals';
import { runReminderCycle } from './services/reminders';
import { User } from './models/User';

async function main() {
  const uri = new URL(env.MONGODB_URI);
  assert(['localhost', '127.0.0.1', '::1'].includes(uri.hostname) && uri.pathname === '/vertexlearn_targets_test', 'Targeting tests only run against local vertexlearn_targets_test MongoDB.');
  await mongoose.connect(env.MONGODB_URI);
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const suffix = new Date().toISOString().replace(/\D/g, '').slice(-12);
  const users = await User.create([
    { name: 'Targeting Instructor', email: `target-instructor-${suffix}@example.test`, password: 'unused', role: 'INSTRUCTOR' },
    { name: 'Assigned Learner', email: `target-student-a-${suffix}@example.test`, password: 'unused', role: 'STUDENT' },
    { name: 'Other Learner', email: `target-student-b-${suffix}@example.test`, password: 'unused', role: 'STUDENT' },
    { name: 'Outside Learner', email: `target-student-c-${suffix}@example.test`, password: 'unused', role: 'STUDENT' },
  ]);
  const [instructor, assigned, other, outside] = users;
  const course = await Course.create({ title: `Targeting Course ${suffix}`, description: 'Course for assignment target integration checks.', category: 'Testing', difficulty: 'Beginner', instructor: instructor._id, status: 'PUBLISHED' });
  await Enrollment.create([assigned, other].map(student => ({ student: student._id, course: course._id })));
  const token = (user: typeof instructor) => jwt.sign({ sub: String(user._id), role: user.role }, env.JWT_ACCESS_SECRET, { expiresIn: '15m' });
  const call = (path: string, user: typeof instructor, init: RequestInit = {}) => fetch(`${base}${path}`, { ...init, headers: { Authorization: `Bearer ${token(user)}`, ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...init.headers } });
  const future = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
  try {
    await Promise.all([User.init(), Course.init(), Enrollment.init(), Assignment.init(), Quiz.init(), QuizAttempt.init(), Notification.init()]);
    const roster = await call(`/instructor/courses/${course.id}/students`, instructor);
    assert.equal(roster.status, 200);
    assert.equal((await roster.json() as any).data.students.length, 2);

    const assignmentForm = (targets?: string[], title = `Targeted assignment ${suffix}`, notifyStudents = false) => { const form = new FormData(); form.set('courseId', course.id); form.set('title', title); form.set('instructions', 'Submit a short explanation.'); form.set('deadline', future); if (targets) form.set('assignedStudentIds', JSON.stringify(targets)); if (notifyStudents) form.set('notifyStudents', 'true'); return form; };
    const assignmentResponse = await call('/assignments', instructor, { method: 'POST', body: assignmentForm([String(assigned._id)], `Targeted assignment ${suffix}`, true) });
    assert.equal(assignmentResponse.status, 201);
    const assignment = (await assignmentResponse.json() as any).data.assignment;
    for (const [user, expected] of [[assigned, 1], [other, 0]] as const) {
      const list = await call(`/assignments?courseId=${course.id}`, user);
      const data = (await list.json() as any).data;
      assert.equal(data.assignments.length, expected, 'assignment list respects its target');
      if (user === assigned) assert.equal('assignedStudents' in data.assignments[0], false, 'student response does not expose other learners IDs');
    }
    const rejectedSubmit = await call(`/assignments/${assignment._id}/submit`, other, { method: 'POST', body: (() => { const form = new FormData(); form.set('text', 'An unauthorized submission'); return form; })() });
    assert.equal(rejectedSubmit.status, 404, 'non-target cannot submit');
    const defaultAssignmentResponse = await call('/assignments', instructor, { method: 'POST', body: assignmentForm(undefined, `All-course assignment ${suffix}`) });
    assert.equal(defaultAssignmentResponse.status, 201);
    const defaultAssignment = (await defaultAssignmentResponse.json() as any).data.assignment;
    assert.equal(await Notification.exists({ 'metadata.assignmentId': String(defaultAssignment._id) }), null, 'assignment notifications are off unless explicitly enabled');
    assert.equal((await (await call(`/assignments?courseId=${course.id}`, other)).json() as any).data.assignments.length, 1, 'empty target list preserves all-enrolled behavior');
    const invalidForm = assignmentForm([String(outside._id)]);
    assert.equal((await call('/assignments', instructor, { method: 'POST', body: invalidForm })).status, 400, 'non-enrolled targets are rejected');

    await runReminderCycle();
    const assignedNotices = (await (await call('/notifications', assigned)).json() as any).data.notifications;
    const otherNotices = (await (await call('/notifications', other)).json() as any).data.notifications;
    assert(assignedNotices.some((notice: any) => notice.title.includes(`Targeted assignment ${suffix}`)), 'target receives assignment notice');
    assert.equal(otherNotices.some((notice: any) => notice.title.includes(`Targeted assignment ${suffix}`)), false, 'non-target receives no assignment or deadline notice');

    const quizResponse = await call('/quizzes', instructor, { method: 'POST', body: JSON.stringify({ courseId: course.id, title: `Targeted quiz ${suffix}`, published: false, assignedStudentIds: [String(assigned._id)], questions: [{ prompt: 'Pick the correct answer', type: 'MCQ', options: ['Correct', 'Wrong'], correctAnswers: ['Correct'] }] }) });
    assert.equal(quizResponse.status, 201);
    const draftQuiz = (await quizResponse.json() as any).data.quiz;
    const silentQuizResponse = await call('/quizzes', instructor, { method: 'POST', body: JSON.stringify({ courseId: course.id, title: `Silent published quiz ${suffix}`, published: true, assignedStudentIds: [String(assigned._id)], questions: [{ prompt: 'Pick one', type: 'MCQ', options: ['Yes', 'No'], correctAnswers: ['Yes'] }] }) });
    assert.equal(silentQuizResponse.status, 201);
    const silentQuiz = (await silentQuizResponse.json() as any).data.quiz;
    assert.equal(await Notification.exists({ type: 'QUIZ_AVAILABLE', 'metadata.quizId': String(silentQuiz._id) }), null, 'publishing does not notify without an explicit opt-in');
    const beforeDraftPublish = (await (await call(`/quizzes?courseId=${course.id}`, assigned)).json() as any).data.quizzes;
    assert.equal(beforeDraftPublish.some((item: any) => String(item._id || item.id) === String(draftQuiz._id)), false, 'unpublished assigned quiz is hidden');
    assert.equal(beforeDraftPublish.some((item: any) => String(item._id || item.id) === String(silentQuiz._id)), true, 'published assigned quiz remains visible');
    const publishedResponse = await call(`/quizzes/${draftQuiz._id}`, instructor, { method: 'PATCH', body: JSON.stringify({ published: true, notifyStudents: true }) });
    assert.equal(publishedResponse.status, 200);
    const quiz = (await publishedResponse.json() as any).data.quiz;
    const targetedQuizList = (await (await call(`/quizzes?courseId=${course.id}`, assigned)).json() as any).data.quizzes;
    assert.equal(targetedQuizList.some((item: any) => String(item._id || item.id) === String(quiz._id)), true, 'published target quiz is visible');
    assert.equal('assignedStudents' in targetedQuizList[0], false, 'student quiz response does not expose target learner IDs');
    const otherQuizList = (await (await call(`/quizzes?courseId=${course.id}`, other)).json() as any).data.quizzes;
    assert.equal(otherQuizList.some((item: any) => String(item._id || item.id) === String(quiz._id) || String(item._id || item.id) === String(silentQuiz._id)), false, 'quiz list respects its target');
    assert.equal((await call(`/quizzes/${quiz._id}/attempt`, other, { method: 'POST', body: '{}' })).status, 404, 'non-target cannot start the quiz');
    assert.equal((await call(`/quizzes/${quiz._id}/attempt`, assigned, { method: 'POST', body: '{}' })).status, 201, 'target can start the quiz');
    const finalAssignedNotices = (await (await call('/notifications', assigned)).json() as any).data.notifications;
    const finalOtherNotices = (await (await call('/notifications', other)).json() as any).data.notifications;
    assert(finalAssignedNotices.some((notice: any) => notice.type === 'QUIZ_AVAILABLE' && notice.metadata?.quizId === quiz._id), 'target receives quiz availability notification');
    assert.equal(finalOtherNotices.some((notice: any) => notice.type === 'QUIZ_AVAILABLE'), false, 'non-target receives no quiz notification');
    console.log('Assignment targeting integration passed: roster access, selected/default recipients, assignment visibility and submit authorization, quiz visibility/attempt authorization, notification targeting, and invalid-recipient validation.');
  } finally {
    await new Promise(resolve => setTimeout(resolve, 50));
    await Promise.all([AssignmentSubmission.deleteMany({ course: course._id }), Assignment.deleteMany({ course: course._id }), QuizAttempt.deleteMany({ course: course._id }), Quiz.deleteMany({ course: course._id }), Enrollment.deleteMany({ course: course._id }), Notification.deleteMany({ user: { $in: users.map(user => user._id) } }), PlatformActivity.deleteMany({ user: { $in: users.map(user => user._id) } }), UserActivityEvent.deleteMany({ user: { $in: users.map(user => user._id) } }), Course.deleteOne({ _id: course._id }), User.deleteMany({ _id: { $in: users.map(user => user._id) } })]);
    await new Promise<void>(resolve => server.close(() => resolve()));
    await mongoose.disconnect();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
