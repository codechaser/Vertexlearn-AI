# Browser E2E testing

## Run locally

Requirements: Node.js, dependencies from `npm ci`/`npm install`, a local MongoDB instance, and Playwright Chromium.

```powershell
npx playwright install chromium
npm run test:e2e
```

Playwright starts a test API on port `4401` and Vite on `5174`; the regular development ports are left untouched. The test database defaults to `mongodb://127.0.0.1:27017/vertexlearn_e2e`. Configuration refuses a non-local Mongo host or any database name other than exactly `vertexlearn_e2e`. Tests create uniquely named synthetic records in that database and do not connect to the development or production database. The seeded test accounts are:

- Student: `omjee@vertexlearn.local` / `Learn123!`
- Instructor: `maya@vertexlearn.local` / `Learn123!`
- Admin: `admin@vertexlearn.local` / `ChangeMe123!`

The suite uses an isolated test database; it does not delete test data between runs. The Playwright setup project seeds demo records and creates a fresh course fixture before browser tests.

## Test structure

- `e2e/global-setup.ts` seeds the isolated database.
- `e2e/setup.e2e.ts` creates published, pending, and ownership-boundary course fixtures through APIs.
- `e2e/journeys.e2e.ts` runs the serial Student, Instructor, and Admin desktop workflows.
- `e2e/responsive.e2e.ts` checks the Pixel-sized Chromium viewport, mobile navigation, dark mode, Hindi labels, keyboard focus, and horizontal overflow.
- `e2e/helpers.ts` contains browser login, generated media, screenshot, and error-capture helpers.
- `playwright.config.ts` enforces local-only E2E MongoDB, starts isolated web servers, retains traces/videos/screenshots on failure, and writes the HTML report.

AI-generated responses, summaries, flashcards, plans, material indexing, and quiz drafts are deterministic browser mocks. The student player uses a short WebM generated inside the browser session. Authentication, course and admin workflows, notes/bookmarks, submissions, quiz scoring, notification preferences, certificate PDF generation/download, and access denials call the actual local API.

## Results and screenshots

`npm run test:e2e` was executed locally on November 27, 2026: **5 passed** (setup, three desktop role journeys, and mobile responsive journey). The run also verified course approvals across multiple pages after the isolated E2E database had accumulated more than 50 pending records. Representative screenshots are:

- [Student dashboard](../artifacts/e2e/screenshots/student-dashboard.png)
- [Student course player](../artifacts/e2e/screenshots/student-course-player.png)
- [Student community](../artifacts/e2e/screenshots/student-community.png)
- [Instructor analytics](../artifacts/e2e/screenshots/instructor-analytics.png)
- [Instructor community](../artifacts/e2e/screenshots/instructor-community.png)
- [Admin dashboard](../artifacts/e2e/screenshots/admin-dashboard.png)
- [Admin audit log](../artifacts/e2e/screenshots/admin-audit-log.png)
- [Mobile catalog, dark mode, Hindi](../artifacts/e2e/screenshots/mobile-course-catalog-dark-hindi.png)

The HTML report is written to `artifacts/e2e/report/`; failure traces, videos, and attachments are under `artifacts/e2e/results/`. GitHub Actions installs Chromium, runs the E2E suite against the separate `vertexlearn_e2e` Mongo database, and uploads `artifacts/e2e/` even when a test fails. The workflow was updated locally; a hosted GitHub Actions run was not triggered or verified in this workspace.
