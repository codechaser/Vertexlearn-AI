# VertexLearn AI

An AI-powered MERN learning platform. Milestones 1–6 include authentication, role-protected course management, learner dashboards, course enrollment and playback, lesson progress, notes/bookmarks, assignments and grading, quizzes, AI/RAG tutoring and study plans, course reviews, timezone-aware learning streaks and badges, historical DAU analytics, certificates, reminders, admin moderation, discussions, announcements, notifications, and audit logging.

## Requirements

- Node.js 20 or newer
- MongoDB 7+ (local or Atlas)

## Run locally

1. Copy `.env.example` to `.env` and set unique `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and a secure admin password (`Copy-Item .env.example .env` in PowerShell).
2. Start MongoDB and install packages: `npm install` (or `npm ci` for the lockfile versions).
3. Load demonstration accounts and published courses: `npm run seed`.
4. Start API and frontend together: `npm run dev`.
5. Visit `http://localhost:5173` (API health: `http://localhost:4000/api/v1/health`). Uploaded resources are stored locally under `backend/uploads` during development and served through authenticated file routes (50 MB per file).

PowerShell command sequence (with MongoDB already running):

```powershell
Copy-Item .env.example .env
npm install
npm run seed
npm run dev
```

Demo logins: `omjee@vertexlearn.local` / `Learn123!` (student), `maya@vertexlearn.local` / `Learn123!` (instructor). Admin credentials are `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` from `.env`. Seed is idempotent and never overwrites existing user passwords. The demo learner is enrolled in React and Python, with persisted lesson progress for resume and course completion displays.

Instructors can assign each assignment or quiz to selected active learners enrolled in that course, or leave the selection blank for all current and future enrollees. Student lists, submissions, quiz attempts, assignment reminders, and quiz availability notifications enforce those targets.

The public registration endpoint always assigns the `STUDENT` role. Instructors submit new courses for review; an admin must publish them before they appear in the catalog. Students can access course content only after enrollment. Enrolled students can leave one editable review on each published course. A completed lecture or submitted quiz qualifies as learning activity for local-date streaks; course completion, a seven-day streak, and a 100% quiz award persistent badges. DAU begins only when successful authenticated write events are recorded and is grouped by UTC day; older counts are not inferred from last-seen timestamps. Video, PDF, ZIP, and code files use authenticated local storage in development; configure durable object storage before scaling a production deployment. Coding practice uses a separate Judge0-compatible sandbox; until a private runner is configured, submission requests fail closed with HTTP 503. Topic mastery uses measured quiz and coding attempt data.

## Commands

- `npm run dev` — run frontend and API
- `npm run build` — build both workspaces
- `npm run typecheck` — TypeScript checks
- `npm run seed` — add demo identities and catalog records
- `npm run test:integration` — run MongoDB-backed M2, upload, AI/RAG, M4, certificate/reminder, streak/badge/review/DAU, account/profile/topic/dashboard/analytics integration checks (cleans up its temporary records)
- `npm run test:e2e` — run browser journeys in Chromium desktop and mobile projects against the isolated local `vertexlearn_e2e` database
- Playwright screenshots are saved under `artifacts/e2e/screenshots/`; traces, videos and HTML reports are under `artifacts/e2e/`.
- `npm run lint` / `npm run typecheck` — check frontend, backend, and E2E source

## Focused assignment-target check

This feature has a targeted backend integration test and does not require running the full Playwright suite. It only accepts the isolated local database `vertexlearn_targets_test`:

```powershell
$env:NODE_ENV = "test"
$env:MONGODB_URI = "mongodb://127.0.0.1:27017/vertexlearn_targets_test"
$env:JWT_ACCESS_SECRET = "target-test-access-secret-32-characters"
$env:JWT_REFRESH_SECRET = "target-test-refresh-secret-32-characters"
npm --workspace backend run test:assignment-targets
```

The test creates and removes temporary users, course, assignments, quizzes, and notifications in that database. Do not point it at production or shared data.

## Browser acceptance tests

Install Chromium with `npx playwright install chromium`, then run `npm run test:e2e`. The suite starts its own API and Vite servers on ports 4401 and 5174 so it does not reuse the normal development servers. It only accepts a local MongoDB host and the database name `vertexlearn_e2e`; do not change the guard to point tests at shared or production data. Browser journeys cover Student, Instructor, Admin, ownership/RBAC, and mobile navigation. Vendor AI outputs are mocked; details, screenshots, CI behavior, and known limits are in [Browser E2E testing](docs/e2e-testing.md). Screenshots are saved under `artifacts/e2e/screenshots/`.

## Account recovery and coding practice

Set `EMAIL_DELIVERY_ENABLED=true` and configure SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`) to deliver password reset email. With delivery disabled or SMTP configuration absent, password-reset requests clearly report that email recovery is unavailable; they do not create a reset token or claim an email was sent. With delivery active, responses do not reveal whether an email is registered. Profile pictures are private and stored through the configured local/S3 adapter.

The practice catalog is seeded with one sample problem. `CODE_EXECUTION_ENABLED` defaults to `false`, so the coding workspace remains viewable while submissions return HTTP 503. To enable execution, configure it as `true` with an authenticated HTTPS Judge0-compatible sandbox using `CODE_RUNNER_URL`, `CODE_RUNNER_AUTH_TOKEN`, and `CODE_RUNNER_AUTH_USER`. The API submits to and polls that external service with per-run CPU, wall-time, memory, and timeout limits; it never runs learner code inside the backend process. `EMAIL_DELIVERY_ENABLED` also defaults to `false`; in-app notifications continue to work, and password reset reports that email recovery is unavailable until email delivery is enabled and SMTP is configured. See [deployment setup](docs/deployment.md) and [API documentation](docs/api-documentation.md).

## AI Tutor setup

The app runs without AI credentials; its tutor and generation tools show specific setup guidance until a provider key is configured. For local development, copy the root `.env.example` to `.env`, set `GEMINI_API_KEY`, and keep `AI_CHAT_PROVIDER=gemini`. The defaults are `GEMINI_CHAT_MODEL=gemini-3.5-flash-lite` and `GEMINI_EMBEDDING_MODEL=gemini-embedding-001`. Then restart the backend (`npm run dev` from the repository root). Backend workspace startup loads the monorepo-root `.env` as well as an optional `backend/.env`. Gemini serves tutor chat, course-grounded answers, embeddings, summaries, flashcards, quiz drafts, and study plans; no OpenAI or Anthropic API key is required. Secrets belong only in the backend `.env` or deployment secret store, never in frontend environment variables or chat. `AI_CHAT_ENABLED`, `AI_EMBEDDING_DIMENSIONS`, `AI_CHUNK_SIZE`, and `AI_CHUNK_OVERLAP` are also configurable. Gemini free-tier availability and limits are set by Google and can change; the application surfaces quota/rate-limit failures and does not bypass them.

Instructors can upload PDF/TXT/Markdown materials or index readable lecture resources from Instructor Studio. Students can then ask course-scoped questions with citations, summarize lessons, study saved flashcards, and generate a study plan. AI-generated quizzes stay unpublished until an instructor reviews and publishes them. MongoDB Atlas Vector Search setup, exact APIs, and the bounded local-development fallback are described in [architecture](docs/architecture.md) and [API documentation](docs/api-documentation.md).

## Production deployment

The production target is Vercel (frontend), Render (API), MongoDB Atlas, private S3-compatible storage, server-side Gemini, SMTP, and a private authenticated HTTPS Judge0-compatible runner. Production startup now rejects local MongoDB/storage, non-HTTPS or non-origin CORS entries, missing/identical JWT secrets, missing SMTP sender/host, a missing Gemini key when AI is enabled, and missing authenticated HTTPS runner configuration. The demo seed command refuses production mode.

Set `VITE_API_BASE_URL` before the Vercel build to the Render API URL including `/api/v1`; set backend credentials only in Render's secret store. The API readiness URL is `/api/v1/health`. This repository has not been deployed and no hosted vendor integration has been verified. Follow the [production deployment and smoke-test guide](docs/deployment.md) for the architecture diagram, complete environment reference, release order, CI behavior, smoke checklist, backup, and rollback procedures.

See [architecture](docs/architecture.md), [database schema](docs/database-schema.md), [API documentation](docs/api-documentation.md), and [PRD acceptance matrix](docs/PRD_ACCEPTANCE_MATRIX.md).

## Milestone 4

Milestone 4 adds the admin dashboard and analytics, user search/role/status management, course approval history and moderation, course discussions, announcements, notifications and optional SMTP delivery, audit events, a dark theme, and English/Hindi navigation scaffold. Course completion now generates a private PDF certificate, and the API runs duplicate-safe assignment deadline and opt-in study-plan reminders. Upload storage can use local disk or S3-compatible object storage. The acceptance audit and remaining PRD gaps are in the [PRD acceptance matrix](docs/PRD_ACCEPTANCE_MATRIX.md).

Commands include `npm run lint`, `npm run typecheck`, `npm run build`, and `npm run test:integration` (MongoDB-backed; includes uploads, AI and certificate/reminder workflows).
