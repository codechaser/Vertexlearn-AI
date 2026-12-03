import { test, expect } from '@playwright/test';
import { login, screenshot, watchBrowserErrors } from './helpers';

test('mobile navigation, language, dark theme and keyboard navigation remain usable', async ({ page }) => {
  const browserChecks = watchBrowserErrors(page);
  await login(page, 'omjee@vertexlearn.local', 'Learn123!');
  await expect(page.getByRole('heading').first()).toBeVisible();
  const toggle = page.getByRole('button', { name: 'Toggle navigation' });
  await expect(toggle).toBeVisible();
  await toggle.click();
  const coursesLink = page.getByRole('link', { name: 'My Courses', exact: true }).first();
  await expect(coursesLink).toBeVisible();
  await coursesLink.click();
  await expect(page.getByRole('heading', { name: /Find your/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByLabel('Display language').selectOption('hi');
  await expect(page.getByRole('link', { name: 'मेरे पाठ्यक्रम' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toBeVisible();
  await screenshot(page, 'mobile-course-catalog-dark-hindi');
  await browserChecks.assertClean();
});

test('instructor workspace stays usable on mobile and in dark Hindi mode', async ({ page }) => {
  const browserChecks = watchBrowserErrors(page);
  await login(page, 'maya@vertexlearn.local', 'Learn123!');
  await page.goto('/instructor/learning');
  await expect(page.getByRole('heading', { name: 'Instructor Studio' })).toBeVisible();
  await expect(page.locator('.manage-course-picker')).toBeVisible();
  await expect(page.getByText('Course curriculum')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByLabel('Display language').selectOption('hi');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toBeVisible();
  await screenshot(page, 'instructor-workspace-mobile-dark-hindi');
  await browserChecks.assertClean();
});

test('instructor layout has no horizontal overflow at laptop, tablet and 390px widths', async ({ page }) => {
  await login(page, 'maya@vertexlearn.local', 'Learn123!');
  await page.goto('/instructor/learning');
  await expect(page.getByRole('heading', { name: 'Instructor Studio' })).toBeVisible();
  for (const viewport of [{ width: 1366, height: 900 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${viewport.width}px layout should not overflow horizontally`).toBeTruthy();
  }
  await screenshot(page, 'instructor-workspace-390');
});
