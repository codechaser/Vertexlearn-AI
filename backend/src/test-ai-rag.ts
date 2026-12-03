import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { randomUUID } from 'node:crypto';

const testUri = process.env.MONGODB_URI || '';
let parsedTestUri: URL;
try { parsedTestUri = new URL(testUri); } catch { throw new Error('RAG integration tests require MONGODB_URI to target the isolated local vertexlearn_e2e database.'); }
const testDbName = decodeURIComponent(parsedTestUri.pathname.replace(/^\//, ''));
if (process.env.NODE_ENV !== 'test' || !['127.0.0.1', 'localhost', '::1'].includes(parsedTestUri.hostname) || !['vertexlearn_e2e', 'vertexlearn_ai_acceptance_test'].includes(testDbName)) {
  throw new Error('RAG integration tests refuse non-test or non-local databases; use vertexlearn_e2e or vertexlearn_ai_acceptance_test on localhost.');
}
process.env.AI_CHAT_ENABLED = 'true';

async function pdfBuffer(text: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ margin: 48 });
    const chunks: Buffer[] = [];
    pdf.on('data', chunk => chunks.push(Buffer.from(chunk)));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
    pdf.fontSize(12).text(text);
    pdf.end();
  });
}

async function main() {
  const [mongooseModule, envModule, aiProviders, appModule, models, userModel, courseModel, storageModule, greetingModule] = await Promise.all([
    import('mongoose'), import('./config/env'), import('./services/aiProviders'), import('./app'), import('./models/AI'),
    import('./models/User'), import('./models/Course'), import('./services/storage'), import('./services/tutorGreeting'),
  ]);
  const mongoose = mongooseModule.default;
  const { env } = envModule;
  const { setTestProviders } = aiProviders;
  const { app } = appModule;
  const { AIUsage, DocumentChunk, DocumentSource, TutorSession } = models;
  const { User } = userModel;
  const { Course } = courseModel;
  const { storage } = storageModule;
  const { tutorGreeting } = greetingModule;
  const suffix = randomUUID();
  const email = `rag-instructor-${suffix}@example.test`;
  const password = `Test-${randomUUID()}-Pass!`;
  const sourceTitles = ['react-components-official-notes.md', 'react-components-retry-notes.txt', 'cpp-vector-other-course.pdf'];
  let instructorId = '';
  const courseIds: string[] = [];
  let server: any;
  const queryCalls: string[] = [];
  const documentCalls: string[] = [];
  const chatPrompts: string[] = [];
  let failNextEmbedding = false;
  const vector = Array(env.AI_EMBEDDING_DIMENSIONS).fill(0);
  vector[0] = 1;

  for (const greeting of ['Hi', 'Hello!', 'Hey.', 'Hlo', 'Good morning', 'Good evening', 'Thanks', 'Thank you!']) {
    assert(tutorGreeting(greeting), `Recognizes simple greeting or thanks: ${greeting}`);
  }
  assert.equal(tutorGreeting('Hi, can you explain React components?'), null, 'academic question stays on RAG path');
  assert.equal(tutorGreeting('Thanks, what is JSX?'), null, 'thanks followed by an academic question stays on RAG path');

  await mongoose.connect(env.MONGODB_URI);
  try {
    const user = await User.create({ name: 'RAG Test Instructor', email, password: await bcrypt.hash(password, 10), role: 'INSTRUCTOR' });
    instructorId = String(user._id);
    const makeCourse = async (title: string) => {
      const course = await Course.create({ title, description: 'An isolated test course for validating course-scoped material indexing and retrieval.', category: 'RAG Acceptance', instructor: user._id, status: 'PUBLISHED' });
      courseIds.push(String(course._id));
      return String(course._id);
    };
    const reactCourseId = await makeCourse(`React.js — Complete Guide RAG Test ${suffix.slice(0, 8)}`);
    const otherCourseId = await makeCourse(`Data Structures RAG Isolation Test ${suffix.slice(0, 8)}`);
    const emptyCourseId = await makeCourse(`Empty Course RAG Test ${suffix.slice(0, 8)}`);
    setTestProviders({
      embed: async (text, taskType) => {
        if (failNextEmbedding) throw Object.assign(new Error('simulated temporary provider failure'), { status: 503 });
        if (taskType === 'RETRIEVAL_DOCUMENT') documentCalls.push(text);
        else queryCalls.push(text);
        return vector;
      },
      chat: async (_system, prompt) => { chatPrompts.push(prompt); return 'React components are reusable functions that return JSX. For example, GreetingCard receives a name prop and renders a heading. [1]'; },
    });

    const serverPromise = new Promise<void>(resolve => { server = app.listen(0, () => resolve()); });
    await serverPromise;
    const address = server.address();
    assert(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api/v1`;
    const loginResponse = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const loginBody = await loginResponse.json() as any;
    assert.equal(loginResponse.status, 200, JSON.stringify(loginBody));
    const token = loginBody.data.accessToken as string;
    const request = (url: string, init: RequestInit = {}) => fetch(`${base}${url}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) } });
    const uploadText = async (courseId: string, filename: string, text: string, mime = 'text/markdown') => {
      const form = new FormData();
      form.append('file', new Blob([text], { type: mime }), filename);
      const response = await request(`/ai/courses/${courseId}/materials`, { method: 'POST', body: form });
      return { response, body: await response.json() as any };
    };

    const fixturePath = path.resolve(process.cwd(), '..', 'e2e', 'fixtures', 'react-components.md');
    const reactMaterial = await fs.readFile(fixturePath, 'utf8');
    const markdown = await uploadText(reactCourseId, sourceTitles[0], reactMaterial);
    assert.equal(markdown.response.status, 201, JSON.stringify(markdown.body));
    assert.equal(markdown.body.data.source.status, 'completed');

    failNextEmbedding = true;
    const retryUpload = await uploadText(reactCourseId, sourceTitles[1], `${reactMaterial}\n\nAdditional example: a reusable React component can receive a title prop and return a heading.`, 'text/plain');
    failNextEmbedding = false;
    assert.equal(retryUpload.response.status, 503, JSON.stringify(retryUpload.body));
    const failedSource = await DocumentSource.findOne({ courseId: reactCourseId, sourceTitle: sourceTitles[1] }).lean() as any;
    assert.equal(failedSource?.status, 'failed');
    assert.match(failedSource?.error || '', /temporarily unavailable/i);
    const retryResponse = await request(`/ai/courses/${reactCourseId}/materials/${failedSource._id}/retry`, { method: 'POST' });
    const retried = await retryResponse.json() as any;
    assert.equal(retryResponse.status, 200, JSON.stringify(retried));
    assert.equal(retried.data.source.status, 'completed');

    const pdfText = 'A C++ vector stores elements in a contiguous sequence. It provides indexed access and can grow as elements are appended. This content belongs only to the second isolated course.';
    const pdfForm = new FormData();
    const generatedPdf = await pdfBuffer(pdfText);
    pdfForm.append('file', new Blob([new Uint8Array(generatedPdf)], { type: 'application/pdf' }), sourceTitles[2]);
    const pdfResponse = await request(`/ai/courses/${otherCourseId}/materials`, { method: 'POST', body: pdfForm });
    const pdfBody = await pdfResponse.json() as any;
    assert.equal(pdfResponse.status, 201, JSON.stringify(pdfBody));
    assert.equal(pdfBody.data.source.status, 'completed');

    const listedResponse = await request(`/ai/courses/${reactCourseId}/materials`);
    const listed = await listedResponse.json() as any;
    assert.equal(listedResponse.status, 200);
    assert.deepEqual(new Set(listed.data.sources.map((source: any) => source.sourceTitle)), new Set(sourceTitles.slice(0, 2)));
    assert(listed.data.sources.every((source: any) => source.status === 'completed'));

    const reactChunks = await DocumentChunk.find({ courseId: reactCourseId, status: 'completed' }).lean() as any[];
    const otherChunks = await DocumentChunk.find({ courseId: otherCourseId, status: 'completed' }).lean() as any[];
    assert(reactChunks.length >= 2, 'longer material is split into multiple persisted chunks');
    assert(reactChunks.every(chunk => String(chunk.courseId) === reactCourseId));
    assert(otherChunks.length > 0 && otherChunks.every(chunk => String(chunk.courseId) === otherCourseId));
    assert(reactChunks.concat(otherChunks).every(chunk => chunk.embedding.length === 1536 && chunk.embeddingSpace === `${env.GEMINI_EMBEDDING_MODEL}:1536`));
    assert(reactChunks.some(chunk => chunk.chunkText.includes('GreetingCard')));
    assert(otherChunks.some(chunk => chunk.chunkText.includes('C++ vector stores elements')));
    assert(documentCalls.length > 0);

    const createSession = async (courseId: string) => {
      const response = await request('/ai/chat/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ courseId }) });
      const body = await response.json() as any;
      assert.equal(response.status, 201, JSON.stringify(body));
      return String(body.data.session._id);
    };
    const sendMessage = async (sessionId: string, message: string) => {
      const response = await request(`/ai/chat/sessions/${sessionId}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message }) });
      return { response, body: await response.json() as any };
    };

    const reactSession = await createSession(reactCourseId);
    const queryCountBeforeGreeting = queryCalls.length;
    const greeting = await sendMessage(reactSession, 'Hi!');
    assert.equal(greeting.response.status, 200);
    assert.match(greeting.body.data.answer, /course|learn/i);
    assert.deepEqual(greeting.body.data.citations, []);
    assert.equal(queryCalls.length, queryCountBeforeGreeting, 'greeting bypasses Gemini embedding and retrieval');
    assert.equal(chatPrompts.length, 0, 'greeting bypasses Gemini chat generation');
    assert.equal((await TutorSession.findById(reactSession).lean() as any).title, 'New conversation', 'a greeting does not become the chat title');

    const academic = await sendMessage(reactSession, 'Explain React components with a practical example.');
    assert.equal(academic.response.status, 200, JSON.stringify(academic.body));
    assert.match(academic.body.data.answer, /GreetingCard|component/i);
    assert(chatPrompts.at(-1)?.includes('GreetingCard'));
    assert(!chatPrompts.at(-1)?.includes('C++ vector stores elements'));
    assert(academic.body.data.citations.some((citation: any) => sourceTitles.slice(0, 2).includes(citation.title)));
    assert(academic.body.data.citations.every((citation: any) => sourceTitles.slice(0, 2).includes(citation.title)));
    const storedCitation = await TutorSession.findById(reactSession).lean() as any;
    assert.equal(storedCitation.title, 'Explain React components with a practical example.');
    assert(storedCitation.messages.some((message: any) => message.role === 'assistant' && message.citations?.some((citation: any) => citation.title === sourceTitles[0])));

    const isolatedSession = await createSession(otherCourseId);
    const isolated = await sendMessage(isolatedSession, 'Explain React components with an example.');
    assert.equal(isolated.response.status, 200);
    assert(isolated.body.data.citations.length > 0);
    assert(isolated.body.data.citations.every((citation: any) => citation.title === sourceTitles[2]));
    assert(chatPrompts.at(-1)?.includes('C++ vector stores elements'));
    assert(!chatPrompts.at(-1)?.includes('GreetingCard'));

    const emptySession = await createSession(emptyCourseId);
    const chatsBeforeEmptyCourse = chatPrompts.length;
    const empty = await sendMessage(emptySession, 'Explain React components with a practical example.');
    assert.equal(empty.response.status, 200);
    assert.match(empty.body.data.answer, /not find enough indexed material/i);
    assert.deepEqual(empty.body.data.citations, []);
    assert.equal(chatPrompts.length, chatsBeforeEmptyCourse, 'empty courses do not get unsupported generated answers');
    assert(queryCalls.includes('Explain React components with a practical example.'));

    console.log('AI RAG integration passed: greetings bypass providers; PDF/TXT/Markdown uploads extract, embed, persist and retry; chunks use 1536-dimensional Gemini space; course retrieval is isolated; answer citations match uploaded source names; empty-course questions fail safely.');
  } finally {
    setTestProviders(undefined);
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (courseIds.length) {
      const sources = await DocumentSource.find({ courseId: { $in: courseIds } }).lean() as any[];
      for (const source of sources) if (source.sourceKey?.startsWith('upload:')) await storage.delete(source.sourceKey.slice('upload:'.length)).catch(() => {});
      await Promise.all([
        DocumentChunk.deleteMany({ courseId: { $in: courseIds } }), DocumentSource.deleteMany({ courseId: { $in: courseIds } }),
        TutorSession.deleteMany({ user: instructorId, course: { $in: courseIds } }), AIUsage.deleteMany({ user: instructorId }),
        Course.deleteMany({ _id: { $in: courseIds } }),
      ]);
    }
    if (instructorId) await User.deleteOne({ _id: instructorId });
    await mongoose.disconnect();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
