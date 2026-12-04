import { test, expect, type Dialog, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { courseFixture, login, makeWebm, screenshot, watchBrowserErrors, type CourseFixture } from './helpers';

const api = process.env.E2E_API_URL || 'http://127.0.0.1:4401/api/v1';
const studentPassword = 'StudentE2E123!';
const instructorEmail = 'maya@vertexlearn.local';
const instructorPassword = 'Learn123!';
const adminEmail = 'admin@vertexlearn.local';
const adminPassword = 'ChangeMe123!';
let course: CourseFixture;
let learnerEmail: string;
let discussionTitle: string;
let instructorCourseTitle: string;
let instructorCourseId: string;

async function mockAiForStudent(page: Page) {
  let messages: { _id: string; requestId?: string; generationStatus?: string; role: string; content: string; citations: unknown[] }[] = [];
  let sessionId = '';
  const tutorRequestIds: string[] = [];
  await page.route('**/api/v1/ai/lectures/*/summarize', route => route.fulfill({ json: { success: true, data: { summary: { overview: 'A concise E2E lesson summary.', keyConcepts: ['Small steps'], definitions: [{ term: 'Progress', definition: 'Saved learning activity.' }], revisionPoints: ['Review one idea'] } } } }));
  await page.route('**/api/v1/ai/chat/**', async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname.endsWith('/sessions') && method === 'POST') {
      sessionId = 'session-e2e';
      return route.fulfill({ json: { success: true, data: { session: { _id: sessionId, course: course.courseId, title: 'E2E Tutor', mode: 'Intermediate', messages: [] } } } });
    }
    if (url.pathname.endsWith('/sessions') && method === 'GET') return route.fulfill({ json: { success: true, data: { sessions: [] } } });
    if (method === 'POST' && url.pathname.endsWith('/messages')) {
      const body = route.request().postDataJSON() as { message: string; requestId: string };
      tutorRequestIds.push(body.requestId);
      if (!messages.length) messages.push({ _id: 'user-e2e', requestId: body.requestId, generationStatus: 'pending', role: 'user', content: body.message, citations: [] });
      if (tutorRequestIds.length === 1) { messages[0].generationStatus = 'failed'; return route.fulfill({ status: 503, json: { success: false, error: 'Gemini free-tier quota or rate limit reached. Check current Google AI Studio usage and retry when available.' } }); }
      messages[0].generationStatus = 'complete';
      messages.push({ _id: 'assistant-e2e', requestId: body.requestId, generationStatus: 'complete', role: 'assistant', content: 'A test tutor response with a small example.', citations: [] });
      return route.fulfill({ json: { success: true, data: { answer: messages[1].content, citations: [], sessionId, requestId: body.requestId } } });
    }
    if (method === 'GET' && url.pathname.endsWith(`/sessions/${sessionId}/messages`)) return route.fulfill({ json: { success: true, data: { messages } } });
    if (method === 'GET' && url.pathname.endsWith(`/sessions/${sessionId}`)) {
      return route.fulfill({ json: { success: true, data: { session: { _id: sessionId, course: course.courseId, title: 'E2E Tutor', mode: 'Intermediate', messages } } } });
    }
    if (method === 'PUT') return route.fulfill({ json: { success: true, data: { session: { _id: sessionId } } } });
    return route.continue();
  });
  let cardsGenerated = false;
  const cards = [{ id: 'card-e2e', front: 'What records lesson progress?', back: 'Completing a lesson records progress.', reviewed: false, difficult: false }];
  await page.route(`**/api/v1/ai/modules/${course.moduleId}/flashcards*`, route => {
    if (route.request().method() === 'POST') { cardsGenerated = true; return route.fulfill({ json: { success: true, data: { cards } } }); }
    return route.fulfill({ json: { success: true, data: { cards: cardsGenerated ? cards : [] } } });
  });
  let generatedPlan: object | null = null;
  const plan = { goal: 'Prepare for browser acceptance', dailyMinutes: 30, weeklyTargets: ['Review one lesson', 'Practice one quiz'], tasks: [{ _id: 'task-e2e', day: new Date().toISOString(), title: 'Review the lesson', type: 'revision', durationMinutes: 15, course: { title: course.title } }] };
  await page.route('**/api/v1/ai/study-plan*', route => {
    if (route.request().method() === 'POST') { generatedPlan = plan; return route.fulfill({ json: { success: true, data: { plan } } }); }
    return route.fulfill({ json: { success: true, data: { plan: generatedPlan } } });
  });
  return () => tutorRequestIds;
}

test.describe.serial('VertexLearn role journeys', () => {
  test.beforeAll(async () => { course = await courseFixture(); });

  test('student registers, learns, completes course and downloads certificate', async ({ page }) => {
    test.setTimeout(90_000);
    const browserChecks = watchBrowserErrors(page);
    learnerEmail = `e2e.student.${Date.now()}@example.test`;
    discussionTitle = `E2E community report ${Date.now()}`;
    await page.goto('/login');
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
    await page.getByLabel('Email address').fill(`unknown.${Date.now()}@example.test`);
    browserChecks.allowExpectedApiFailure('/auth/forgot-password', 503);
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByRole('alert')).toContainText('Password reset email is unavailable');
    await page.goto('/login');
    await page.getByRole('button', { name: 'Create an account', exact: true }).click();
    const registration = page.locator('.login-form');
    await expect(registration).toBeVisible();
    expect(await registration.evaluate(form => (form as HTMLFormElement).checkValidity())).toBeFalsy();
    await page.getByLabel('Your name').fill('E2E Student');
    await page.getByLabel('Email address').fill(learnerEmail);
    await page.locator('input[name="password"]').fill(studentPassword);
    await page.getByRole('button', { name: 'Create your account' }).click();
    await expect(page.locator('.dashboard')).toBeVisible({ timeout: 12_000 });
    await screenshot(page, 'student-dashboard');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.goto('/login');
    await page.getByLabel('Email address').fill(learnerEmail);
    await page.locator('input[name="password"]').fill('IncorrectE2EPassword!');
    browserChecks.allowExpectedApiFailure('/auth/login', 401);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Email or password is incorrect')).toBeVisible();
    await login(page, learnerEmail, studentPassword);

    const webm = await makeWebm(page);
    await page.route('https://e2e.test/lecture.webm', route => route.fulfill({ status: 200, contentType: 'video/webm', headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(webm, 'base64') }));
    const tutorRequestIds = await mockAiForStudent(page);
    await page.goto('/courses');
    await page.getByPlaceholder('Try “React”, “design”, or “data”…').fill(course.title);
    await page.getByRole('button', { name: /Find a course/ }).click();
    await expect(page.getByRole('link', { name: course.title, exact: true })).toBeVisible();
    await page.getByRole('link', { name: course.title, exact: true }).click();
    await expect(page.getByRole('heading', { name: course.title })).toBeVisible();
    await page.getByRole('button', { name: /Enroll and start learning/ }).click();
    await expect(page.getByText(/You're enrolled/)).toBeVisible();
    await page.getByRole('link', { name: /Open course player/ }).click();
    const video = page.locator('video');
    await expect(video).toBeVisible();
    await video.evaluate((element: HTMLVideoElement) => element.play());
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.paused)).toBeFalsy();
    await video.evaluate((element: HTMLVideoElement) => element.pause());
    await expect(page.getByRole('heading', { name: 'A tiny playable lesson' })).toBeVisible();
    await video.evaluate((element: HTMLVideoElement) => { element.currentTime = Math.min(element.duration || 0.1, 0.2); element.dispatchEvent(new Event('timeupdate')); });
    await page.getByPlaceholder('Capture a useful thought while it’s fresh…').fill('Remember the small steps example.');
    await page.getByRole('button', { name: /Save note/ }).click();
    await expect(page.getByText('Remember the small steps example.')).toBeVisible();
    await page.getByRole('button', { name: /Bookmark this moment/ }).click();
    await expect(page.locator('.bookmark-row')).toBeVisible();
    await page.getByRole('button', { name: 'Summarize this lecture' }).click();
    await expect(page.getByText('A concise E2E lesson summary.')).toBeVisible();
    await screenshot(page, 'student-course-player');

    await page.goto(`/courses/${course.courseId}/work`);
    await page.getByPlaceholder('Or write a short response…').fill('I learned by taking one small step at a time.');
    await page.getByRole('button', { name: /Submit assignment/ }).click();
    await expect(page.getByText(/Assignment submitted/)).toBeVisible();
    await page.getByRole('button', { name: 'Start quiz' }).click();
    await expect(page.getByRole('heading', { name: 'Take your time. Think it through.' })).toBeVisible();
    await page.getByLabel('Mark complete').check();
    await page.getByRole('button', { name: 'Submit answers' }).click();
    await expect(page.getByText('QUIZ RESULTS')).toBeVisible();
    await page.goto('/profile');
    await expect(page.getByRole('heading', { name: 'Profile and security' })).toBeVisible();
    await page.getByLabel('Full name').fill('E2E Profile Updated');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByRole('status')).toContainText('Profile saved.');
    await page.locator('.profile-avatar-row input[type=file]').setInputFiles({ name: 'e2e-avatar.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') });
    await expect(page.getByRole('status')).toContainText('Profile picture updated.');
    await expect(page.locator('.profile-avatar-row img')).toBeVisible();
    const practiceDataResponsePromise = page.waitForResponse(response => response.url().includes('/api/v1/practice') && response.request().method() === 'GET');
    await page.goto('/practice');
    await expect(page.getByRole('heading', { name: 'Coding practice' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sum Two Integers' })).toBeVisible();
    await page.getByLabel('Source code editor').fill('a, b = map(int, input().split())\nprint(a + b)');
    const practiceDataResponse = await practiceDataResponsePromise;
    const practiceId = (await practiceDataResponse.json()).data.problems[0]._id as string;
    browserChecks.allowExpectedApiFailure(`/practice/${practiceId}/submit`, 503);
    await page.getByRole('button', { name: 'Run and submit' }).click();
    await expect(page.getByRole('status')).toContainText('Code execution is currently disabled');
    await screenshot(page, 'student-coding-practice');
    await page.goto('/progress');
    await expect(page.getByRole('heading', { name: 'Topic mastery' })).toBeVisible();
    await expect(page.getByText('General', { exact: true })).toBeVisible();

    await page.goto('/tutor');
    await page.getByRole('button', { name: 'New conversation' }).first().click();
    await page.getByPlaceholder('Ask a follow-up…').fill('Can you explain this lesson simply?');
    browserChecks.allowExpectedApiFailure('/ai/chat/sessions/session-e2e/messages', 503);
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByText(/Gemini free-tier quota or rate limit reached/)).toBeVisible();
    await page.getByRole('button', { name: 'Retry response' }).click();
    await expect(page.getByText('A test tutor response with a small example.')).toBeVisible();
    expect(tutorRequestIds()).toHaveLength(2);
    expect(tutorRequestIds()[0]).toBe(tutorRequestIds()[1]);
    await page.getByRole('button', { name: 'Flashcards' }).click();
    await page.getByRole('button', { name: 'Generate flashcards' }).click();
    await expect(page.getByRole('button', { name: /What records lesson progress/ })).toBeVisible();
    await page.locator('button.flashcard').click();
    await expect(page.getByText('Completing a lesson records progress.')).toBeVisible();
    await page.goto('/study-plan');
    await page.getByRole('button', { name: /Create my plan/ }).click();
    await expect(page.getByText('Review the lesson')).toBeVisible();
    await page.goto('/notifications');
    const studyReminder = page.getByLabel('Daily study reminders');
    if (!await studyReminder.isChecked()) await studyReminder.click();
    await expect(studyReminder).toBeChecked();
    await expect(page.getByText('Preferences saved.')).toBeVisible();

    const progressResponse = page.waitForResponse(response => response.url().includes(`/lectures/${course.lectureId}/progress`) && response.request().method() === 'PUT' && response.request().postDataJSON()?.completed === true);
    await page.goto(`/learn/${course.courseId}/${course.lectureId}`);
    await expect(page.locator('video')).toBeVisible();
    await page.getByRole('button', { name: 'Mark complete' }).click();
    const completionResponse = await progressResponse;
    expect(completionResponse.status()).toBe(200);
    const completion = (await completionResponse.json()).data;
    expect(completion.courseProgress).toBe(100);
    expect(completion.certificate.status).toBe('READY');
    await page.goto('/certificates');
    await expect(page.getByRole('heading', { name: course.title })).toBeVisible();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download PDF' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.pdf$/);
    await expect.poll(async () => {
      const saved = path.resolve('artifacts/e2e', download.suggestedFilename());
      await download.saveAs(saved);
      const bytes = await readFile(saved);
      return bytes.subarray(0, 4).toString('ascii');
    }).toBe('%PDF');

    await page.goto(`/courses/${course.courseId}`);
    await page.getByLabel('Course rating').selectOption('5');
    await page.getByLabel('Written review').fill('The lesson was clear and helpful.');
    await page.getByRole('button', { name: 'Submit review' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'review was saved' })).toBeVisible();
    await page.getByLabel('Written review').fill('Updated review after finishing the course.');
    await page.getByRole('button', { name: 'Update review' }).click();
    await expect(page.locator('.course-review p')).toContainText('Updated review after finishing the course.');
    await page.goto('/courses');
    await page.getByPlaceholder('Try “React”, “design”, or “data”…').fill(course.title);
    await page.getByRole('button', { name: /Find a course/ }).click();
    await page.getByLabel('Filter by minimum rating').selectOption('4');
    await expect(page.getByRole('link', { name: course.title, exact: true })).toBeVisible();
    const ratedCard = page.locator('.catalog-card').filter({ hasText: course.title });
    await expect(ratedCard.getByText(/5\.0 \(1\)/)).toBeVisible();
    await screenshot(page, 'student-rated-catalog');
    await page.goto('/');
    await expect(page.getByText('Day streak')).toBeVisible();
    await expect(page.getByText('Perfect Score')).toBeVisible();
    await screenshot(page, 'student-streak-badges');
    await page.goto('/community');
    await page.getByRole('textbox', { name: /clear question or topic/i }).fill(discussionTitle);
    await page.getByPlaceholder('Add context so others can help…').fill('Please review this test thread.');
    await page.getByRole('button', { name: 'Post discussion' }).click();
    await expect(page.getByText('Discussion posted.')).toBeVisible();
    await page.getByRole('button', { name: 'Report discussion' }).click();
    await expect(page.getByText('Report sent to course moderators.')).toBeVisible();
    await page.getByRole('button', { name: /Announcements/ }).click();
    await expect(page.getByRole('heading', { name: 'E2E welcome' })).toBeVisible();
    await screenshot(page, 'student-community');
    await browserChecks.assertClean();
  });

  test('instructor creates and manages a course, content, assignments, quizzes and community', async ({ page }) => {
    const browserChecks = watchBrowserErrors(page);
    await login(page, instructorEmail, instructorPassword);
    await page.goto('/instructor');
    instructorCourseTitle = `Instructor E2E ${Date.now()}`;
    await page.getByPlaceholder('e.g. The fundamentals of…').fill(instructorCourseTitle);
    await page.getByPlaceholder('What will learners explore or be able to do?').fill('A browser-created course used to verify instructor workflows and admin review.');
    await page.getByPlaceholder('e.g. Design').fill('Browser QA');
    await page.getByRole('button', { name: 'Submit for review' }).click();
    await expect(page.getByText('Course submitted for admin review.')).toBeVisible();
    await page.getByRole('link', { name: /Manage course content/ }).click();
    const coursePicker = page.getByLabel('Choose a course');
    await coursePicker.selectOption({ label: instructorCourseTitle });
    const analytics = page.getByRole('heading', { name: 'Learner analytics' });
    await expect(analytics).toBeVisible();
    await screenshot(page, 'instructor-workspace');

    await page.getByPlaceholder('New module title').fill('E2E module');
    await page.getByRole('button', { name: 'Add module' }).click();
    await expect(page.locator('.managed-module b', { hasText: 'E2E module' })).toBeVisible();
    await page.getByRole('button', { name: 'Add a lecture to E2E module' }).click();
    await expect(page.locator('#lecture-form')).toHaveAttribute('open', '');
    await page.getByPlaceholder('e.g. Intro to components').fill('E2E lecture');
    await page.getByPlaceholder('What will learners take away?').fill('A sufficiently detailed transcript that explains learning steps and prepares course material for controlled testing.');
    await page.getByLabel('Learning objectives').fill('Compose reusable components\nManage component props and state');
    await page.locator('input[name="resources"]').first().setInputFiles({ name: 'lesson-handout.txt', mimeType: 'text/plain', buffer: Buffer.from('A learner handout uploaded from the real instructor browser flow.') });
    await page.getByRole('button', { name: 'Save lecture' }).click();
    await expect(page.getByText('Lecture added to the module.')).toBeVisible();
    await expect(page.locator('.module-lecture-row').filter({ hasText: 'E2E lecture' })).toContainText('2 objectives');
    const createdLectureRow = page.locator('.module-lecture-row').filter({ hasText: 'E2E lecture' });
    await createdLectureRow.getByRole('button', { name: 'Edit' }).click();
    const lectureDialog = page.getByRole('dialog', { name: 'Edit lecture' });
    await expect(lectureDialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(lectureDialog).not.toBeVisible();
    await createdLectureRow.getByRole('button', { name: 'Edit' }).click();
    await lectureDialog.getByLabel('Learning objectives').fill('Compose reusable components\nManage props and state');
    await lectureDialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Lecture updated.')).toBeVisible();
    await page.locator('input[name="file"]').setInputFiles({ name: 'e2e-material.txt', mimeType: 'text/plain', buffer: Buffer.from('A small test document about deliberate learning and consistent practice. '.repeat(5)) });
    await page.route('**/api/v1/ai/courses/*/materials', async route => {
      if (route.request().method() === 'POST') {
        await route.fulfill({ json: { success: true, data: { source: { _id: 'source-e2e', sourceTitle: 'e2e-material.txt', status: 'completed' } } } });
      } else {
        await route.continue();
      }
    });
    await page.getByRole('button', { name: /Upload and index/ }).click();
    await expect(page.getByText('Course material indexed and ready for the AI tutor.')).toBeVisible();

    await page.locator('details.manage-disclosure summary').filter({ hasText: 'Create an assignment' }).click();
    await expect(page.locator('input[name="notifyStudents"]').nth(0)).not.toBeChecked();
    await page.getByPlaceholder('Assignment title').fill('Instructor E2E assignment');
    await page.getByPlaceholder('Describe the task and submission expectations').fill('Submit a short reflection on the uploaded learning material.');
    const deadline = new Date(Date.now() + 8 * 86400000);
    await page.getByLabel('Deadline').fill(new Date(deadline.getTime() - deadline.getTimezoneOffset() * 60000).toISOString().slice(0, 16));
    await page.getByRole('button', { name: 'Publish assignment' }).click();
    await expect(page.getByText('Assignment created. Notifications are off.')).toBeVisible();

    await page.locator('details.manage-disclosure summary').filter({ hasText: 'Create a quiz' }).click();
    await expect(page.locator('input[name="notifyStudents"]').nth(1)).not.toBeChecked();
    await page.getByPlaceholder('Quick knowledge check').fill('Instructor E2E quiz draft');
    await page.getByLabel('Prompt').last().fill('What makes a good learning habit?');
    await page.getByLabel('Options (one per line)').fill('Small steps\nConsistent review');
    await page.getByRole('radio', { name: 'Consistent review' }).check();
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Quiz saved as an unpublished draft.')).toBeVisible();
    const savedDraft = await page.evaluate(async ({ courseTitle, apiBase }) => {
      const token = localStorage.getItem('vertex_access');
      const coursesResponse = await fetch(`${apiBase}/courses/mine`, { headers: { Authorization: `Bearer ${token}` } });
      const coursesPayload = await coursesResponse.json();
      const courseId = coursesPayload.data.courses.find((item: { title: string }) => item.title === courseTitle)._id;
      const response = await fetch(`${apiBase}/quizzes?courseId=${courseId}`, { headers: { Authorization: `Bearer ${token}` } });
      const payload = await response.json();
      return payload.data.quizzes.find((item: { title: string }) => item.title === 'Instructor E2E quiz draft') as { published: boolean };
    }, { courseTitle: instructorCourseTitle, apiBase: api });
    expect(savedDraft.published).toBe(false);

    await page.locator('.ai-index-row select').selectOption({ label: 'E2E module · E2E lecture' });
    await page.route('**/api/v1/ai/lectures/*/generate-quiz', route => route.fulfill({ json: { success: true, data: { quiz: { _id: 'quiz-draft-e2e', title: 'Controlled AI quiz draft', questions: Array.from({ length: 5 }, (_, index) => ({ prompt: `Review question ${index + 1}?`, type: 'MCQ', difficulty: 'Beginner', options: ['Practice', 'Ignore it'], correctAnswers: ['Practice'], acceptableAnswers: [], explanation: 'Practice supports learning.' })) } } } }));
    await page.getByRole('button', { name: 'Generate quiz draft' }).click();
    await expect(page.getByRole('heading', { name: /Review draft · Controlled AI quiz draft/ })).toBeVisible();
    await expect(page.getByText('Review question 1?')).toBeVisible();
    await page.route('**/api/v1/quizzes/quiz-draft-e2e', route => route.fulfill({ json: { success: true, data: { quiz: { _id: 'quiz-draft-e2e', published: true } } } }));
    await page.getByRole('button', { name: 'Approve and publish' }).click();
    await expect(page.getByText('Reviewed AI quiz published for enrolled students.')).toBeVisible();

    await page.getByLabel('Choose a course').selectOption({ label: course.title });
    const learnerSearch = page.getByLabel('Search learners');
    await learnerSearch.fill(learnerEmail);
    await expect(page.locator('.analytics-student')).toHaveCount(1);
    await learnerSearch.fill('no-matching-learner');
    await expect(page.getByText('No learners match this search.')).toBeVisible();
    await page.locator('.select-review select').selectOption(course.assignmentId);
    const submissionSearch = page.getByLabel('Search submissions');
    await submissionSearch.fill(learnerEmail);
    await expect(page.locator('.submission-review')).toHaveCount(1);
    await submissionSearch.fill('no-matching-submission');
    await expect(page.getByText('No submissions match this search.')).toBeVisible();

    const courseSelectCommunity = page;
    await courseSelectCommunity.goto('/community');
    await courseSelectCommunity.getByLabel('Course', { exact: true }).selectOption({ label: instructorCourseTitle });
    await courseSelectCommunity.getByPlaceholder('A clear question or topic').fill(`Instructor discussion ${Date.now()}`);
    await courseSelectCommunity.getByPlaceholder('Add context so others can help…').fill('A discussion for the browser acceptance run.');
    await courseSelectCommunity.getByRole('button', { name: 'Post discussion' }).click();
    await expect(courseSelectCommunity.getByText('Discussion posted.')).toBeVisible();
    await courseSelectCommunity.getByRole('button', { name: new RegExp(`Instructor discussion`) }).last().click();
    await courseSelectCommunity.getByPlaceholder('Add a reply…').fill('Thanks for opening the discussion; here is an instructor reply.');
    await courseSelectCommunity.getByRole('button', { name: 'Reply' }).click();
    await expect(courseSelectCommunity.getByText('Thanks for opening the discussion; here is an instructor reply.')).toBeVisible();
    await courseSelectCommunity.getByRole('button', { name: 'Announcements' }).click();
    await courseSelectCommunity.getByPlaceholder('Announcement title').fill('Instructor E2E announcement');
    await courseSelectCommunity.getByPlaceholder('Share an update with your enrolled learners…').fill('The course workspace is ready for review.');
    await courseSelectCommunity.getByRole('button', { name: 'Publish announcement' }).click();
    await expect(courseSelectCommunity.getByText('Announcement sent to enrolled learners.')).toBeVisible();
    await screenshot(courseSelectCommunity, 'instructor-community');
    instructorCourseId = await page.evaluate(async ({ title, apiBase }) => {
      const response = await fetch(`${apiBase}/courses/mine`, { headers: { Authorization: `Bearer ${localStorage.getItem('vertex_access')}` } });
      const payload = await response.json();
      return payload.data.courses.find((item: { title: string }) => item.title === title)._id as string;
    }, { title: instructorCourseTitle, apiBase: api });
    browserChecks.allowExpectedApiFailure(`/courses/${course.protectedCourseId}`, 403);
    const forbidden = await page.evaluate(async ({ id, apiBase }) => (await fetch(`${apiBase}/courses/${id}`, { method: 'PATCH', headers: { Authorization: `Bearer ${localStorage.getItem('vertex_access')}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Unauthorized edit attempt' }) })).status, { id: course.protectedCourseId, apiBase: api });
    expect(forbidden).toBe(403);
    browserChecks.allowExpectedApiFailure('/admin/overview', 403);
    const adminDenied = await page.evaluate(async apiBase => (await fetch(`${apiBase}/admin/overview`, { headers: { Authorization: `Bearer ${localStorage.getItem('vertex_access')}` } })).status, api);
    expect(adminDenied).toBe(403);
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/$/);
    await browserChecks.assertClean();
  });

  test('admin reviews users and courses, moderates a report and inspects analytics and audit', async ({ page, browser }) => {
    const browserChecks = watchBrowserErrors(page);
    await login(page, adminEmail, adminPassword);
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'Admin console' })).toBeVisible();
    await screenshot(page, 'admin-dashboard');
    await page.getByRole('button', { name: 'Analytics' }).click();
    await expect(page.getByText('Average quiz score')).toBeVisible();
    await page.getByLabel('DAU date range').selectOption('7');
    const analyticsResponse = await page.evaluate(async apiBase => { const response = await fetch(`${apiBase}/admin/analytics?days=7`, { headers: { Authorization: `Bearer ${localStorage.getItem('vertex_access')}` } }); return response.json(); }, api);
    expect(analyticsResponse.data.dailyActiveUsers).toHaveLength(7);
    expect(analyticsResponse.data).toHaveProperty('earliestDauDate');
    await screenshot(page, 'admin-historical-dau');

    await page.getByRole('button', { name: 'Users' }).click();
    await page.getByLabel('Search users').fill(learnerEmail);
    const row = page.getByRole('row').filter({ hasText: learnerEmail });
    await expect(row).toBeVisible();
    const acceptConfirmations = (dialog: Dialog) => dialog.accept();
    page.on('dialog', acceptConfirmations);
    await row.locator('select').selectOption('INSTRUCTOR');
    await expect(page.getByText('User record updated and audit logged.')).toBeVisible();
    await row.getByRole('button', { name: 'Suspend' }).click();
    await expect(page.getByText('Suspended', { exact: true })).toBeVisible();
    await row.getByRole('button', { name: 'Activate' }).click();
    await expect(page.getByText('User record updated and audit logged.')).toBeVisible();
    page.off('dialog', acceptConfirmations);

    const otherInstructor = await browser.newPage();
    await login(otherInstructor, learnerEmail, studentPassword);
    const denied = await otherInstructor.evaluate(async ({ id, apiBase }) => (await fetch(`${apiBase}/courses/${id}`, { method: 'PATCH', headers: { Authorization: `Bearer ${localStorage.getItem('vertex_access')}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Another owner course edit' }) })).status, { id: instructorCourseId, apiBase: api });
    expect(denied).toBe(403);
    await otherInstructor.close();

    const firstApprovalPage = page.waitForResponse(response => response.url().includes('/admin/courses/pending') && response.status() === 200);
    await page.getByRole('button', { name: 'Course approvals' }).click();
    await firstApprovalPage;
    const approval = page.locator('.approval-row').filter({ hasText: instructorCourseTitle });
    const approvalPager = page.locator('.admin-pager');
    while (!(await approval.count()) && await approvalPager.count()) {
      const nextPage = approvalPager.getByRole('button', { name: 'Next' });
      if (await nextPage.isDisabled()) break;
      const nextApprovalPage = page.waitForResponse(response => response.url().includes('/admin/courses/pending') && response.status() === 200);
      await nextPage.click();
      await nextApprovalPage;
    }
    await expect(approval).toBeVisible();
    await approval.getByRole('button', { name: 'Review course' }).click();
    await page.getByRole('button', { name: 'Approve course' }).click();
    await expect(page.getByText('Course review saved. The instructor has been notified.')).toBeVisible();
    const rejection = page.locator('.approval-row').filter({ hasText: course.rejectionCourseTitle });
    await expect(rejection).toBeVisible();
    await rejection.getByRole('button', { name: 'Review course' }).click();
    await page.getByLabel('Rejection remarks').fill('Please add a clearer course outline before approval.');
    await page.getByRole('button', { name: 'Reject' }).click();
    await expect(page.getByText('Course review saved. The instructor has been notified.')).toBeVisible();

    await page.getByRole('button', { name: 'Moderation' }).click();
    const report = page.locator('.approval-row').filter({ hasText: discussionTitle });
    await expect(report).toBeVisible();
    await report.getByRole('button', { name: 'Hide & resolve' }).click();
    await expect(page.getByText('Moderation action recorded in the audit log.')).toBeVisible();
    let promptIndex = 0;
    page.on('dialog', dialog => dialog.accept(dialog.type() === 'prompt' ? (promptIndex++ === 0 ? 'E2E platform notice' : 'A short admin announcement for browser testing.') : undefined));
    await page.getByRole('button', { name: 'Send platform update' }).click();
    await expect(page.getByText(/Platform update sent/)).toBeVisible();
    await page.getByRole('button', { name: 'Audit log' }).click();
    await expect(page.getByText(/content moderated|course approved|user updated/i).first()).toBeVisible();
    await screenshot(page, 'admin-audit-log');
    await browserChecks.assertClean();
  });
});
