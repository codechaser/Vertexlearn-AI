import { expect, test, type APIRequestContext } from '@playwright/test';
import mongoose from 'mongoose';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DocumentChunk } from '../backend/src/models/AI';
import { login, watchBrowserErrors } from './helpers';

const api = process.env.E2E_API_URL || 'http://127.0.0.1:4401/api/v1';
const instructorEmail = 'maya@vertexlearn.local';
const instructorPassword = 'Learn123!';
const studentEmail = 'omjee@vertexlearn.local';
const studentPassword = 'Learn123!';
const adminEmail = 'admin@vertexlearn.local';
const adminPassword = 'ChangeMe123!';

async function getToken(request: APIRequestContext, email: string, password: string) {
  const response = await request.post(`${api}/auth/login`, { data: { email, password } });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()).data.accessToken as string;
}

test('live Gemini RAG indexes genuine React notes and cites the uploaded source', async ({ page, request }) => {
  test.setTimeout(180_000);
  const browserChecks = watchBrowserErrors(page);
  const appDisplaySdkRequests: string[] = [];
  page.on('request', requestEvent => {
    if (new URL(requestEvent.url()).pathname.endsWith('/api/v1/display/sdk')) appDisplaySdkRequests.push(requestEvent.url());
  });

  const instructorToken = await getToken(request, instructorEmail, instructorPassword);
  const adminToken = await getToken(request, adminEmail, adminPassword);
  const studentToken = await getToken(request, studentEmail, studentPassword);
  const title = `React Components RAG Acceptance ${Date.now()}`;
  const create = await request.post(`${api}/courses`, {
    headers: { Authorization: `Bearer ${instructorToken}` },
    data: {
      title,
      description: 'An isolated development course used to verify React component document indexing and course grounded answers.',
      category: 'RAG Acceptance',
      difficulty: 'Beginner',
      modules: [],
    },
  });
  expect(create.status(), await create.text()).toBe(201);
  const course = (await create.json()).data.course;
  const courseId = String(course._id);
  const publish = await request.patch(`${api}/admin/courses/${courseId}/review`, {
    headers: { Authorization: `Bearer ${adminToken}` },
    data: { decision: 'PUBLISHED', reason: 'Isolated live RAG acceptance test' },
  });
  expect(publish.ok(), await publish.text()).toBeTruthy();
  const enroll = await request.post(`${api}/enrollments`, {
    headers: { Authorization: `Bearer ${studentToken}` },
    data: { id: courseId },
  });
  expect(enroll.ok(), await enroll.text()).toBeTruthy();

  await login(page, instructorEmail, instructorPassword);
  await page.goto('/instructor/learning');
  const coursePicker = page.getByLabel('Choose a course');
  await expect(coursePicker.locator('option').filter({ hasText: title })).toHaveCount(1);
  await coursePicker.selectOption(courseId);
  const manager = page.locator('.ai-material-manager');
  const sourceTitle = 'react-components-live-acceptance.md';
  const sample = await readFile(path.resolve('e2e/fixtures/react-components.md'));
  await manager.locator('input[type="file"]').setInputFiles({ name: sourceTitle, mimeType: 'text/markdown', buffer: sample });
  await manager.getByRole('button', { name: 'Upload and index' }).click();
  await expect(manager.locator('.ai-ingest-status')).toContainText(sourceTitle, { timeout: 90_000 });
  await expect(manager.locator('.ai-ingest-status')).toContainText('completed', { timeout: 90_000 });

  const materialResponse = await request.get(`${api}/ai/courses/${courseId}/materials`, {
    headers: { Authorization: `Bearer ${instructorToken}` },
  });
  expect(materialResponse.ok(), await materialResponse.text()).toBeTruthy();
  const materials = (await materialResponse.json()).data.sources;
  expect(materials).toContainEqual(expect.objectContaining({ sourceTitle, status: 'completed' }));
  await mongoose.connect(process.env.E2E_MONGODB_URI || 'mongodb://127.0.0.1:27017/vertexlearn_e2e');
  try {
    const chunks = await DocumentChunk.find({ courseId, sourceKey: materials[0].sourceKey, status: 'completed' }).lean() as any[];
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every(chunk => String(chunk.courseId) === courseId)).toBeTruthy();
    expect(chunks.every(chunk => chunk.embedding.length === 1536 && chunk.embeddingSpace === 'gemini-embedding-001:1536')).toBeTruthy();
    expect(chunks.some(chunk => chunk.chunkText.includes('GreetingCard'))).toBeTruthy();
    console.log(`Persisted live Gemini chunks: ${chunks.length}; vector dimension: ${chunks[0].embedding.length}; space: ${chunks[0].embeddingSpace}.`);
  } finally {
    await mongoose.disconnect();
  }

  await page.getByRole('button', { name: 'Sign out' }).click();
  await login(page, studentEmail, studentPassword);
  await page.goto('/tutor');
  await page.locator('.ai-toolbar select').first().selectOption(courseId);
  const composer = page.getByPlaceholder('Ask a follow-up…');
  await composer.fill('Explain React components with a practical example.');
  await page.getByRole('button', { name: 'Send message' }).click();
  const answer = page.locator('.ai-message.assistant').last();
  await expect(answer).toContainText(/component|JSX/i, { timeout: 120_000 });
  await expect(answer.locator('.ai-citations')).toContainText(sourceTitle);
  await expect(page.locator('.ai-error')).toHaveCount(0);
  await browserChecks.assertClean();
  expect(appDisplaySdkRequests).toEqual([]);
  console.log(`Live Gemini RAG browser acceptance passed for isolated course ${courseId}; source ${sourceTitle} was indexed and cited.`);
});
