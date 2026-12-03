import { expect, type Page } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

export type CourseFixture = { courseId: string; title: string; moduleId: string; lectureId: string; assignmentId: string; quizId: string; protectedCourseId: string; rejectionCourseId: string; rejectionCourseTitle: string };
export async function courseFixture(): Promise<CourseFixture> {
  return JSON.parse(await readFile(path.resolve('artifacts/e2e/course-fixture.json'), 'utf8')) as CourseFixture;
}
export async function login(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('.content')).toBeVisible();
}
export function watchBrowserErrors(page: Page) {
  // Use local system fallbacks in browser tests so an external font CDN cannot stall navigation or screenshots.
  void page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
  const pageErrors: string[] = [];
  const apiFailures: string[] = [];
  const expectedApiFailures = new Set<string>();
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('response', response => {
    if (!response.url().includes('/api/v1/') || response.status() < 400) return;
    const path = new URL(response.url()).pathname;
    const key = `${response.status()} ${path}`;
    if (!expectedApiFailures.delete(key)) apiFailures.push(key);
  });
  page.on('requestfailed', request => {
    const failure = request.failure()?.errorText || 'request failed';
    if (request.url().includes('/api/v1/') && failure !== 'net::ERR_ABORTED') apiFailures.push(`${failure} ${request.url()}`);
  });
  return {
    allowExpectedApiFailure(path: string, status: number) { expectedApiFailures.add(`${status} /api/v1${path}`); },
    async assertClean() {
    expect(pageErrors, 'uncaught frontend exceptions').toEqual([]);
    expect(apiFailures, 'failed API calls in the browser workflow').toEqual([]);
    expect([...expectedApiFailures], 'expected API error paths that did not occur').toEqual([]);
    },
  };
}
export async function screenshot(page: Page, name: string) {
  const directory = path.resolve('artifacts/e2e/screenshots');
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: path.join(directory, `${name}.png`), fullPage: true, timeout: 30_000 });
}
export async function makeWebm(page: Page) {
  return page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const context = canvas.getContext('2d')!;
    const stream = canvas.captureStream(12);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    const stopped = new Promise<Blob>(resolve => { recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' })); });
    recorder.start();
    const started = performance.now();
    await new Promise<void>(resolve => {
      const frame = () => {
        const elapsed = performance.now() - started;
        context.fillStyle = elapsed % 400 < 200 ? '#4b32a8' : '#27c9d5';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = '#ffffff';
        context.font = '24px sans-serif';
        context.fillText('VertexLearn E2E', 48, 94);
        if (elapsed < 1200) requestAnimationFrame(frame);
        else resolve();
      };
      frame();
    });
    recorder.stop();
    const blob = await stopped;
    stream.getTracks().forEach(track => track.stop());
    const buffer = await blob.arrayBuffer();
    return btoa(String.fromCharCode(...new Uint8Array(buffer)));
  });
}
