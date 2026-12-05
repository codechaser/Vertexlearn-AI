# Production deployment and operations

This guide prepares a deployment; it does not create or configure hosted services. Production release requires the external accounts, credentials, allowlists, and smoke tests below. Never copy secret values into this document, Vercel frontend variables, source control, screenshots, or logs.

## Architecture

```mermaid
flowchart LR
  Browser -->|HTTPS SPA| Vercel["Vercel: React/Vite frontend"]
  Vercel -->|HTTPS /api/v1| Render["Render: Express API"]
  Render -->|TLS, least privilege| Atlas["MongoDB Atlas"]
  Render -->|private objects| S3["Private S3-compatible bucket"]
  Render -->|HTTPS + auth| Judge["Private Judge0-compatible runner"]
  Render -. optional TLS SMTP .-> SMTP["Email provider"]
  Render -->|server-side key| AI["Google Gemini Developer API: chat + embeddings"]
```

The backend owns all database, object-store, email, AI-provider, and runner credentials. Browser-visible `VITE_*` values are public. Production uploads must use private S3-compatible storage; local disk is for development only. The code runner must be separately isolated and reachable by HTTPS with authentication. The API never executes learner code in-process.

## Configuration reference

Set backend values in the Render service's secret/environment settings. Use unique generated values for the JWT secrets and vendor credentials. Do not commit `.env` files.

| Variable | Required for production | Purpose |
|---|---|---|
| `NODE_ENV` | Yes: `production` | Enables production validation and proxy handling. |
| `PORT` | Render assigned | HTTP listener port. |
| `MONGODB_URI` | Yes | Atlas `mongodb+srv://` connection string; URL-encode credentials. |
| `JWT_ACCESS_SECRET` | Yes | Access-token signing secret, at least 32 characters. |
| `JWT_REFRESH_SECRET` | Yes | Distinct refresh-token signing secret, at least 32 characters. |
| `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL` | Optional | JWT lifetime strings; defaults are `15m` and `7d`. |
| `CLIENT_URL` | Yes | Exact HTTPS frontend origin(s), comma-separated; no path, wildcard, or trailing slash. |
| `STORAGE_DRIVER` | Yes: `s3` | Prevents ephemeral Render disk from being used for persistent uploads. |
| `S3_BUCKET`, `S3_REGION` | Yes | Private bucket name and region. |
| `S3_ENDPOINT` | Provider-dependent | Endpoint for S3-compatible services other than AWS. |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Provider-dependent | Set both for key-based access, or neither when workload identity is available. |
| `S3_FORCE_PATH_STYLE` | Provider-dependent | Usually `false` for AWS; use provider-specific setting. |
| `EMAIL_DELIVERY_ENABLED` | Optional; default `false` | Set `true` only when SMTP delivery should be active. When false, SMTP is not required; in-app notifications continue, and password reset returns a clear unavailable response. |
| `SMTP_HOST`, `SMTP_FROM` | Required only when `EMAIL_DELIVERY_ENABLED=true` | SMTP transport and verified sender for password resets/notification email. |
| `SMTP_PORT`, `SMTP_SECURE` | Optional | Default port 587 and TLS mode false (STARTTLS-capable transport). Follow provider settings. |
| `SMTP_USER`, `SMTP_PASSWORD` | Provider-dependent | Set both for authenticated SMTP, or neither for an authorized relay. |
| `PASSWORD_RESET_TOKEN_TTL_MINUTES` | Optional | Expiry from 5 to 120 minutes; default 30. |
| `AI_CHAT_ENABLED` | Yes | Default true; when enabled, Gemini chat and embeddings are used for AI learning features. |
| `AI_CHAT_PROVIDER` | Optional | `gemini` (only supported cloud provider). |
| `GEMINI_API_KEY` | If AI enabled | Server-side Google AI Studio API key for chat and embeddings. Never configure it in Vercel `VITE_*` variables. |
| `GEMINI_CHAT_MODEL` | Optional | Gemini chat model; default `gemini-3.5-flash-lite`. Select a model currently available to the Google AI Studio project. |
| `GEMINI_EMBEDDING_MODEL` | Optional | Gemini embedding model; default `gemini-embedding-001`. |
| `AI_EMBEDDING_DIMENSIONS` | Optional | Must match Gemini output dimensionality and Atlas index; default 1536 (supported by `gemini-embedding-001`). |
| `AI_CHUNK_SIZE`, `AI_CHUNK_OVERLAP`, `AI_VECTOR_INDEX` | Optional | Ingestion limits and Atlas Vector Search index name. Overlap must be smaller than chunk size. |
| `CODE_EXECUTION_ENABLED` | Optional; default `false` | When false, the practice workspace remains available but submissions return HTTP 503. When true, the API requires an authenticated HTTPS runner and never executes code in Express. |
| `CODE_RUNNER_URL` | Required only when `CODE_EXECUTION_ENABLED=true` | Private HTTPS Judge0-compatible API URL. |
| `CODE_RUNNER_AUTH_TOKEN`, `CODE_RUNNER_AUTH_USER` | Required only when code execution is enabled | Runner authentication headers; both required by configuration validation. |
| `CODE_RUNNER_TIMEOUT_MS` | Optional | API request/poll budget from 1–30 seconds; default 15 seconds. Also enforce sandbox-side CPU, wall-time, memory, process, and network limits. |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | Not used by production app | Development/test seed inputs only. The demo seed refuses `NODE_ENV=production`. Bootstrap production admin through a separately controlled procedure. |
| `VITE_API_BASE_URL` | Yes, Vercel build | Public API base URL including `/api/v1`, for example `https://<render-service>.onrender.com/api/v1`. Never put secrets in `VITE_*`. |

The repository's `.env.production.example` contains placeholders only. Keep production values in the hosting provider's secret manager. Gemini free-tier availability and rate limits are controlled by Google, can change, and are not guaranteed; the application does not bypass them. Google's current free-tier terms say submitted content may be used to improve its products, so review [Gemini API pricing and terms](https://ai.google.dev/gemini-api/docs/pricing) before sending private learner/course material. When email delivery is enabled, SMTP can use an authorized relay without username/password, but the application requires a host and sender address. Cloudflare R2 is compatible with the existing AWS SDK v3 storage adapter: set `S3_REGION=auto`, `S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`, and the R2 bucket-scoped S3 credentials; the bucket must remain private. See Cloudflare's [AWS SDK for JavaScript v3 example](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/) and [S3 API compatibility notes](https://developers.cloudflare.com/r2/api/s3/api/). AWS S3 can use a workload identity if available, otherwise provide both access-key variables.

## Pre-deployment checks

1. Review [the PRD acceptance matrix](PRD_ACCEPTANCE_MATRIX.md), this runbook, and the current release commit.
2. Create an Atlas database and least-privilege database user. Restrict network access to the chosen Render egress policy. Configure Atlas backups/point-in-time recovery appropriate to the service tier. Create the `course_chunks_vector` Atlas Search index with the documented vector dimensions and `embeddingSpace` filter if RAG is enabled. Before release, compare Atlas collection indexes with the Mongoose schema definitions; validate existing data before creating unique indexes and verify the unique constraints for enrollment, review, certificate, daily activity, and notification idempotency. Run the Gemini embedding migration in a controlled maintenance window: preview with `npm --workspace backend run ai:reembed-gemini -- --dry-run`, then run `npm --workspace backend run ai:reembed-gemini` with backend DB access and the Gemini key configured. It is resumable; verify the remaining stale count is zero before considering legacy course material fully searchable.
3. Create a private S3-compatible bucket. Block public access, enable encryption and versioning where supported, define lifecycle/backup policy, and give the API only required object read/write/delete access. Verify CORS only if direct browser object access is deliberately introduced; current file authorization is API-mediated.
4. If code execution is part of the initial release, provision a private Judge0-compatible service with worker isolation, no unnecessary network egress, authenticated ingress, and worker-side CPU/wall-time/memory/process limits. Do not expose it publicly. Confirm the HTTPS endpoint and authentication protocol match the application. Otherwise set `CODE_EXECUTION_ENABLED=false`; the workspace remains usable and submissions return 503.
5. If email delivery is part of the initial release, configure a verified SMTP sender and credentials/relay policy, then set `EMAIL_DELIVERY_ENABLED=true`. Confirm reset links point to the canonical Vercel origin. Otherwise leave it false; reset clearly reports that email recovery is unavailable while in-app notifications continue.
6. Create the Render web service from the repository root using the backend Dockerfile or the documented Node build/start commands. Set all required backend variables in Render. Configure health check path `/api/v1/health`; set a reasonable startup and request timeout. Do not run the demo `npm run seed` against production.
7. Build and deploy the frontend on Vercel from `frontend` (or monorepo root with the matching workspace commands), set `VITE_API_BASE_URL` before building, and keep `frontend/vercel.json` SPA fallback active.
8. Set Render `CLIENT_URL` to the exact canonical Vercel origin, redeploy the API, then verify browser CORS from that origin. Use a separate controlled allowlist for any approved preview origin; avoid wildcard origins.
9. Check the backend health URL, Vercel route refresh, production logs for startup/index errors, and required MongoDB indexes. Verify no vendor secret is present in frontend bundles or browser network responses.
10. Complete and record the smoke checklist below before opening registration to users.

### Build and start commands

For Render's Node runtime with repository root as service root:

- Build: `npm ci --include=dev && npm --workspace backend run build` (Render sets `NODE_ENV=production`, so include dev dependencies to install the lockfile-pinned TypeScript compiler used for the build).
- Start: `npm --workspace backend start`

For Vercel, build the frontend workspace with `npm ci && npm --workspace frontend run build`; output directory is `frontend/dist` when building from repository root (or `dist` when the project root is `frontend`). Confirm the configured root/build paths agree. `VITE_API_BASE_URL` is baked into the client at build time.

## Health and operational URLs

- API readiness: `https://<render-service>.onrender.com/api/v1/health` (200 only when MongoDB is connected; 503 means degraded).
- Frontend: `https://<vercel-project>.vercel.app/` and direct refresh checks on nested routes such as `/dashboard`.
- Atlas, S3, SMTP, AI, and Judge0 have no app-owned public health URL. Validate them through the authenticated smoke actions and provider dashboards; do not expose new unauthenticated diagnostic endpoints with secrets or vendor responses.

## Production smoke-test checklist

Record release, date, tester, environment, pass/fail, and sanitized evidence. Use controlled test accounts and non-sensitive course files. This checklist has not been run against hosted services from this workspace.

### Student

- [ ] Register a student and log in; verify a role cannot be selected during registration.
- [ ] Search catalog, open course details, enroll, and verify access control.
- [ ] Play a lecture; verify persisted progress/resume.
- [ ] Submit a quiz and verify score, explanation, and history.
- [ ] Submit an assignment and verify status/feedback flow.
- [ ] Complete a controlled test course; verify one certificate is issued and authorized PDF download works.
- [ ] Request a password reset, receive email, use the link once before expiry, and verify a second use fails. Confirm generic response for unknown addresses.
- [ ] Ask the AI tutor a course-scoped question and verify sourced response; confirm sanitized behavior on provider failure.
- [ ] Upload/download a permitted resource through the API; verify unauthorized user access is denied and objects are not publicly readable.
- [ ] Verify due/study reminders arrive in-app and that notification preferences suppress disabled channels/events.
- [ ] Submit a coding problem; verify an authenticated sandbox result and resource/time-limit behavior.

### Instructor

- [ ] Create a course, submit it for review, and verify it is not public before approval.
- [ ] Upload a course material and lecture resource; verify authorized access and indexing status.
- [ ] Create a quiz and assignment, publish as appropriate, and grade a student submission.
- [ ] Verify course analytics reflect real enrollments, attempts, and submissions.

### Admin

- [ ] Approve/reject a course and verify catalog visibility changes.
- [ ] Search/manage a user, change role/status, and verify revoked access after suspension.
- [ ] Moderate a reported discussion and publish an announcement.
- [ ] Verify historical analytics and audit logs are role-protected and use trustworthy recorded dates.

### Shared integrations and responsive behavior

- [ ] Verify Vercel origin succeeds and an unapproved origin is rejected by CORS.
- [ ] Verify S3 upload, authorized read, denial, and deletion behavior without public ACL access.
- [ ] With `EMAIL_DELIVERY_ENABLED=false`, verify reset shows the unavailable message and in-app notifications still arrive; with it enabled, verify SMTP reset delivery and bounce/failure handling.
- [ ] Verify AI response and a provider outage/error path.
- [ ] Verify reminder scheduler has one active owner or duplicate-safe behavior across API instances.
- [ ] With `CODE_EXECUTION_ENABLED=false`, verify the workspace loads and submissions return 503; when enabled, verify Judge0-compatible runner auth, timeout, CPU, wall-time, memory, and network isolation from the runner's own controls.
- [ ] Check desktop and mobile navigation, dark mode, error/loading states, and the browser console for uncaught errors.

## CI/CD

`.github/workflows/ci.yml` runs on pushes and pull requests. It provisions a disposable MongoDB service, runs audit/lint/typecheck/integration/build, installs Playwright Chromium with system dependencies, then runs Playwright against the separate `vertexlearn_e2e` database and builds both Docker images. The integration database is `vertexlearn_ai_acceptance_test`; the browser database is `vertexlearn_e2e`. Both test suites restrict connections to local MongoDB and their named test databases. Any failed step blocks later steps. No deployment job exists.

CI uses fixed throwaway credentials only for local test/seed processes. They are not production credentials and do not unlock cloud services. Vendor credentials are not needed because integration tests inject controlled providers. If a future deployment workflow is added, supply deployment tokens through GitHub Actions secrets/environments, require protected-branch checks and environment approval, and never store production service secrets in workflow YAML. Configure Vercel/Render build/deploy integrations separately and require successful CI before their deployment trigger.

## Backups and rollback

- Enable Atlas automated backups/PITR where available; set retention and test a restore into a separate database before production launch. Schedule and document a restore drill.
- Enable S3 versioning or provider-equivalent protection and lifecycle policy. Database backups and object backups must be coordinated because MongoDB records reference object keys.
- Before schema/index migrations, take/confirm a restorable database snapshot and deploy backward-compatible changes first. The API initializes selected unique indexes at startup; watch Render startup logs for index failures.
- Keep the previous known-good Render deployment/image and Vercel deployment available. Roll back both to compatible builds if an API contract change causes errors. Do not roll back database changes by destructive restore without assessing writes since the snapshot.
- After rollback, check API health, login, authorized file access, and error rates. Record data written after the snapshot and reconcile before restoring into the live database.
- Rotate affected JWT/vendor credentials immediately if exposure is suspected. JWT secret rotation invalidates existing tokens; communicate the resulting reauthentication requirement.

## Security and operational limits

- Refresh tokens are rotated and stored as a SHA-256 hash server-side; current browser token storage is local storage. A compromised browser origin can read stored tokens. Moving refresh tokens to secure HttpOnly cookies with CSRF protections remains a production hardening item.
- Render production proxy trust is set to one hop so request IP rate limits use the platform client address. Review this if deployment topology changes.
- Authenticated API file routes authorize the user before streaming or issuing a short-lived signed URL. Keep the bucket private; signed URLs are bearer links valid for a short interval.
- Rate limits are process-local. Multiple API instances do not share counters; add shared rate-limit storage if abuse controls must be globally consistent at scale.
- In-process reminder polling is duplicate-safe through unique notification/event claims, but it is not a durable queue. Monitor delivery lag and failures; adopt a durable worker only if operational volume requires it.
- Health confirms API/database readiness, not every third-party integration. Only the smoke checklist proves the live vendor paths.

## Troubleshooting

- **API startup rejected configuration:** verify every production-required variable is present and valid; the app deliberately refuses local MongoDB, local storage, insecure S3 endpoints/origins, identical/short JWT secrets, missing SMTP when email is enabled, a missing `GEMINI_API_KEY` when AI is enabled, or missing authenticated HTTPS runner settings when code execution is enabled.
- **MongoDB connection failure:** verify Atlas user, URL-encoded password, TLS URI, network access, and database permissions. Never paste a connection URI into issue text or logs.
- **Health returns 503:** check Render startup logs and Atlas connectivity; `/api/v1/health` reports database readiness only.
- **CORS failure:** use exact HTTPS Vercel origins (no path/trailing slash) in `CLIENT_URL` and rebuild the frontend with the intended API URL.
- **Uploads fail:** confirm bucket, region, endpoint, IAM/key permissions, multipart limits, and private bucket policy.
- **AI retrieval unavailable:** verify `GEMINI_API_KEY`, the configured Gemini chat and embedding model names, `AI_EMBEDDING_DIMENSIONS`, the Atlas Vector Search index definition (including the `embeddingSpace` filter), and whether stale chunks remain. Use `npm --workspace backend run ai:reembed-gemini -- --dry-run` to inspect the migration count before re-embedding.
- **Password reset email missing:** verify sender authentication, SMTP connectivity, provider suppression/bounce state, and Render logs (which avoid logging mail contents).
- **Runner unavailable:** verify private DNS/egress, HTTPS, runner auth pair, and runner-side resource configuration. API failure is fail-closed; it must not execute code locally.
- **Vercel nested route 404:** verify SPA rewrite and output directory.

## Local Docker stack

The checked-in Compose file is development-only: MongoDB, local disk uploads, and `NODE_ENV=development`. Set distinct throwaway JWT secrets and a local `CLIENT_URL`, then run `docker compose up --build`. It is not a production deployment template. Do not copy production secret examples into source control.
