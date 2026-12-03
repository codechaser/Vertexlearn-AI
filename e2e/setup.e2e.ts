import { test, expect, type APIRequestContext } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const apiBase = process.env.E2E_API_URL || 'http://127.0.0.1:4401/api/v1';
const instructorEmail = 'maya@vertexlearn.local';
const instructorPassword = 'Learn123!';
const adminEmail = 'admin@vertexlearn.local';
const adminPassword = 'ChangeMe123!';

async function login(request: APIRequestContext, email: string, password: string) {
  const response = await request.post(`${apiBase}/auth/login`, { data: { email, password } });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()).data.accessToken as string;
}

test('prepare isolated course fixture through existing APIs', async ({ request }) => {
  const instructorToken = await login(request, instructorEmail, instructorPassword);
  const adminToken = await login(request, adminEmail, adminPassword);
  const title = `E2E Foundations ${Date.now()}`;
  const create = await request.post(`${apiBase}/courses`, {
    headers: { Authorization: `Bearer ${instructorToken}` },
    data: {
      title,
      description: 'A dedicated course for browser acceptance workflows and safe end-to-end verification.',
      category: 'E2E Testing',
      difficulty: 'Beginner',
      modules: [{ title: 'Browser test module', lectures: [{ title: 'A tiny playable lesson', duration: 8, description: 'A short test lesson about learning with clear steps, small examples, and deliberate practice.' , videoUrl: 'https://e2e.test/lecture.webm' }] }],
    },
  });
  expect(create.status(), await create.text()).toBe(201);
  const course = (await create.json()).data.course;
  const published = await request.patch(`${apiBase}/admin/courses/${course._id}/review`, {
    headers: { Authorization: `Bearer ${adminToken}` }, data: { decision: 'PUBLISHED', reason: 'Browser acceptance fixture' },
  });
  expect(published.ok(), await published.text()).toBeTruthy();

  const module = course.modules[0];
  const lecture = module.lectures[0];
  const assignment = await request.post(`${apiBase}/assignments`, {
    headers: { Authorization: `Bearer ${instructorToken}` },
    multipart: { courseId: course._id, title: 'E2E reflection', instructions: 'Write one useful reflection about the lesson.', deadline: new Date(Date.now() + 7 * 86400000).toISOString() },
  });
  expect(assignment.status(), await assignment.text()).toBe(201);
  const quiz = await request.post(`${apiBase}/quizzes`, {
    headers: { Authorization: `Bearer ${instructorToken}` },
    data: { courseId: course._id, title: 'E2E knowledge check', description: 'A short browser test.', published: true, questions: [{ prompt: 'Which action records progress?', type: 'MCQ', options: ['Mark complete', 'Close tab'], correctAnswers: ['Mark complete'], explanation: 'Progress is saved when a lesson is marked complete.', points: 1 }] },
  });
  expect(quiz.status(), await quiz.text()).toBe(201);
  const announcement = await request.post(`${apiBase}/community/announcements`, {
    headers: { Authorization: `Bearer ${instructorToken}` },
    data: { courseId: course._id, title: 'E2E welcome', body: 'Welcome to this browser testing course.' },
  });
  expect(announcement.ok(), await announcement.text()).toBeTruthy();

  const protectedCourseResponse = await request.post(`${apiBase}/courses`, {
    headers: { Authorization: `Bearer ${adminToken}` },
    data: { title: `Admin-owned E2E ${Date.now()}`, description: 'A separate owner record used to assert instructor ownership boundaries in a browser session.', category: 'E2E Testing', difficulty: 'Beginner' },
  });
  expect(protectedCourseResponse.status(), await protectedCourseResponse.text()).toBe(201);
  const protectedCourse = (await protectedCourseResponse.json()).data.course;
  const rejectionCourseTitle = `Instructor rejection E2E ${Date.now()}`;
  const rejectionCourseResponse = await request.post(`${apiBase}/courses`, {
    headers: { Authorization: `Bearer ${instructorToken}` },
    data: { title: rejectionCourseTitle, description: 'A second pending instructor course used to verify the rejection and remarks workflow.', category: 'E2E Testing', difficulty: 'Beginner' },
  });
  expect(rejectionCourseResponse.status(), await rejectionCourseResponse.text()).toBe(201);
  const rejectionCourse = (await rejectionCourseResponse.json()).data.course;

  const destination = path.resolve('artifacts/e2e/course-fixture.json');
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, JSON.stringify({ courseId: String(course._id), title, moduleId: String(module._id), lectureId: String(lecture._id), assignmentId: String((await assignment.json()).data.assignment._id), quizId: String((await quiz.json()).data.quiz._id), protectedCourseId: String(protectedCourse._id), rejectionCourseId: String(rejectionCourse._id), rejectionCourseTitle }, null, 2));
});
