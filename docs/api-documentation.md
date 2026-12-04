# API

All routes use `/api/v1` and return `{success, data}` on success or `{success:false,error}` on failure. Zod validation errors return HTTP 400. Protected requests send `Authorization: Bearer <accessToken>`.

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/health` | Public | API health |
| POST | `/auth/register` | Public | Student signup; accepts name, email, password |
| POST | `/auth/login` | Public | Login and issue access/refresh tokens |
| POST | `/auth/refresh` | Refresh token | Rotate token pair |
| POST | `/auth/logout` | Signed in | Revoke refresh token |
| GET | `/auth/me` | Signed in | Current account |
| POST | `/auth/forgot-password` | Public, rate limited | Request a reset link; response is the same whether an account exists |
| POST | `/auth/reset-password` | Public, rate limited | Consume a one-use token and change password |
| GET/PATCH | `/users/me` | Signed in | Read or update profile name; role/email are not editable here |
| PUT | `/users/me/password` | Signed in | Verify current password and change password; revoke refresh token |
| POST | `/users/me/avatar` | Signed in | Upload private PNG/JPEG/WebP avatar (5 MB maximum) |
| GET | `/practice` | Student | List published coding problems with topic/difficulty filters and personal solve stats |
| GET | `/practice/quizzes` | Student | List published quizzes from enrolled courses without answer keys |
| GET | `/practice/history` | Student | List own submitted quiz scores |
| GET | `/practice/topics` | Signed in | Read own measured topic accuracy and revision suggestions |
| GET | `/practice/submissions/mine` | Student | Read own code verdict history; source code is excluded |
| POST | `/practice/:id/submit` | Student | Submit `{ language, sourceCode }`; execute via configured isolated Judge0-compatible service |
| POST | `/quizzes/:id/attempt` | Enrolled student | Start a timed/untimed quiz; questions may include instructor topic/difficulty tags |
| POST | `/attempts/:id/submit` | Attempt owner | Submit answers, persist topic snapshots and score |
| GET | `/courses` | Public | Published courses; search, category, difficulty, minimum rating, page and limit. Rating averages include visible learner reviews only. |
| GET | `/courses/:id` | Public; optional auth enables owner preview | Published course detail, or the caller's own unpublished course when authenticated as its instructor/admin |
| GET | `/courses/:id/preview` | Owning instructor/admin | Preview a course in any moderation state; other users cannot access it |
| GET | `/courses/:id/reviews` | Public | Visible learner reviews and live average/count |
| GET | `/courses/:id/my-review` | Enrolled student | Current review and review eligibility |
| POST | `/courses/:id/reviews` | Enrolled student | Create one 1–5 star review (3–2000 chars); duplicate creates return 409 |
| PUT | `/courses/:id/reviews/mine` | Enrolled student | Edit the existing review |
| POST | `/courses/:courseId/reviews/:reviewId/report` | Signed in | Report a review for moderation |
| POST | `/courses` | Instructor/admin | Submit course for review |
| PATCH | `/courses/:id` | Owner/admin | Update a course |
| GET | `/courses/mine` | Instructor/admin | Owned courses |
| POST | `/courses/:id/enroll` | Student | Enroll in a published course |
| GET | `/courses/dashboard` | Signed in | Enrollment/progress metrics, accepted coding-problem totals, upcoming unsubmitted assignments, recent quiz results, recommendations, weekly activity, streak and badges |
| GET | `/admin/overview` | Admin | Platform counts |
| GET | `/admin/courses/pending` | Admin | Moderation queue |
| PATCH | `/admin/courses/:id/review` | Admin | Publish/reject with optional reason |
| GET | `/admin/users` | Admin | Paginated users |
| PATCH | `/admin/users/:id` | Admin | Change role or account active status |
| GET | `/admin/analytics?days=7\|30\|90` | Admin | Historical daily active users and platform analytics; includes earliest trustworthy DAU date |
| GET | `/admin/course-review-reports` | Admin | Open course-review reports |
| PATCH | `/admin/course-review-reports/:id` | Admin | Resolve/dismiss report and optionally hide the review |
| GET | `/instructor/courses/:id/analytics` | Owning instructor/admin | Course learner analytics plus visible review average and count |

### Activity definitions

- A qualifying learning day is created by completing a lecture or submitting a quiz. Playback polling, notes, bookmarks, and dashboard reads do not extend a streak. A daily record is unique by user and local `YYYY-MM-DD`; its timezone is captured from the user's validated notification preference at first qualifying activity for that date, or UTC when none is configured. If the timezone later changes, past day records are not rewritten; future events use the new timezone. Date arithmetic uses calendar-day ordinals, so DST transitions do not shorten or lengthen a streak. Current streak includes a run ending today or yesterday; a missed local day displays zero while longest streak remains.
- The first-course badge is awarded when the student's first completed enrollment is recorded; the seven-day badge is awarded once at a seven-day run; perfect-quiz is awarded once after a submitted attempt scores 100%. Badge keys and user awards are unique and safe to retry.
- A review is eligible for a signed-in student enrolled in a published course. Course instructors cannot review their own course. Each student has one review per course and may edit it. Hidden/moderated reviews do not contribute to catalog averages or counts.
- DAU counts unique users with a successful authenticated `POST`, `PUT`, `PATCH`, or `DELETE` action. Failed/forbidden writes, reads/polling, health checks, jobs, login/refresh/logout, and notification reads are excluded. Event records are deduplicated by user, UTC day, normalized action and route. Daily rollups are idempotently refreshed by the existing scheduler and on admin analytics reads. Historical values begin at the first tracked event; no earlier activity is inferred from `lastSeenAt`.

## Learning core

Module and lecture subdocuments remain embedded in `Course` so M1 course data and URLs stay compatible. Instructor routes verify course ownership before writes; lecture and module reads require enrollment (the owning instructor and admins can also read).

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/enrollments` | Student | List the current student's enrolled courses |
| POST | `/enrollments` | Student | Enroll with `{ "id": "courseId" }` |
| GET | `/enrollments/:courseId/progress` | Enrolled student, owner, admin | Completion, assignment and quiz activity |
| GET | `/modules?courseId=...` | Enrolled student, owner, admin | Course outline and lecture metadata |
| POST | `/modules` | Course instructor/admin | Add a module with `{ courseId, title }` |
| PATCH | `/modules/:id` | Course instructor/admin | Rename module |
| PATCH | `/modules/reorder` | Course instructor/admin | Persist module order with `{ courseId, moduleIds }` |
| DELETE | `/modules/:id` | Course instructor/admin | Remove module and its lecture records |
| POST | `/lectures/modules/:moduleId/lectures` | Course instructor/admin | Add lecture; multipart `video`, `resources`, title, description, optional newline-separated `learningObjectives` (up to 10, 300 chars each), duration (minutes), or video URL |
| GET | `/lectures/:id` | Enrolled student, owner, admin | Read lesson and resume position |
| PATCH/DELETE | `/lectures/:id` | Course instructor/admin | Edit or remove lecture; `PATCH` accepts the same optional newline-separated learning objectives field |
| PATCH | `/lectures/modules/:moduleId/lectures/reorder` | Course instructor/admin | Persist ordered lecture IDs |
| GET/PUT | `/lectures/:id/progress` | Enrolled student, owner, admin | Read/update resume position and completion |
| GET/POST | `/lectures/:id/notes` | Enrolled student, owner, admin | List/create timestamped notes |
| PATCH/DELETE | `/lectures/notes/:noteId` | Note owner | Edit/delete note |
| GET/POST | `/lectures/:id/bookmarks` | Enrolled student, owner, admin | List/create timestamped bookmarks |
| DELETE | `/lectures/bookmarks/:bookmarkId` | Bookmark owner | Delete bookmark |
| GET | `/assignments?courseId=...` | Enrolled student, owner, admin | Course assignments and personal submission status; students see only assignments targeted to them or to all enrollees |
| POST | `/assignments` | Course instructor/admin | Create assignment; multipart reference `resources` and optional JSON `assignedStudentIds` supported; empty targets assign all current/future enrollees |
| POST | `/assignments/:id/submit` | Enrolled student | Submit text and/or PDF, ZIP, or code `files` before deadline; target authorization enforced |
| GET | `/assignments/:id/submissions` | Course instructor/admin | Review submissions |
| PATCH | `/submissions/:id/grade` | Course instructor/admin | Grade 0–100 and save feedback |
| GET | `/quizzes?courseId=...` | Enrolled student, owner, admin | List published quizzes for students; students see only quizzes targeted to them or to all enrollees; answer keys omitted |
| POST | `/quizzes` | Course instructor/admin | Create quiz and MCQ, multi-select, or short-answer questions; optional `assignedStudentIds` array must contain active enrolled learner IDs |
| PATCH | `/quizzes/:id` | Course instructor/admin | Update quiz or publish a draft; publishing sends deduplicated availability notices to its target learners |
| POST | `/quizzes/:id/attempt` | Enrolled student | Start timed/untimed attempt without answer keys; target authorization enforced |
| POST | `/attempts/:id/submit` | Attempt owner | Auto-grade and return result/explanations after submission |
| GET | `/attempts/:id` | Attempt owner, course instructor/admin | Resume an active attempt or view submitted result |
| GET | `/quizzes/:id/attempts` | Enrolled student, course instructor/admin | Own history or instructor's course results |
| GET | `/instructor/courses/:id/students` | Course instructor/admin | List active course enrollees for assignment and quiz targeting |
| GET | `/instructor/courses/:id/analytics` | Course instructor/admin | Enrollments, completion, quiz, assignment, and student performance metrics |
| GET | `/files/:filename` | Signed-in user with course access | Securely stream an uploaded course resource |

Uploads accept common video, PDF, ZIP, image, and code/text formats, with an 8-file request limit and 50 MB maximum per file. Production deployments should replace local disk storage with durable private object storage.

## AI and personalized learning

All endpoints are under `/api/v1/ai`; AI endpoints require a bearer token and are limited to 20 requests per user per minute.

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/ai/status` | Signed-in user | Report chat/embedding readiness and server configuration guidance |
| POST | `/ai/courses/:courseId/materials` | Course instructor/admin; multipart `file` | Ingest PDF, TXT, or Markdown file |
| GET | `/ai/courses/:courseId/materials` | Course instructor/admin | Read ingestion status/errors |
| POST | `/ai/lectures/:id/index` | Course instructor/admin | Index lecture description and readable PDF/TXT/Markdown resources |
| POST | `/ai/chat/sessions` | Enrolled student, course instructor/admin | Create course-scoped session; body `{courseId,title?,mode?}` |
| GET | `/ai/chat/sessions?courseId=...` | Session owner | List own chat history |
| GET | `/ai/chat/sessions/:id` | Session owner | Read own messages and citations |
| GET | `/ai/chat/sessions/:id/messages` | Session owner | Read persisted messages and citations; does not call an AI provider |
| POST | `/ai/chat/sessions/:id/messages` | Session owner | Ask grounded question; body `{message,requestId?}`. Messages are stored before generation; retry with the same UUID requestId to resume without duplicating a user message or completed response. |
| PUT | `/ai/chat/sessions/:id/mode` | Session owner | Set Beginner/Intermediate/Advanced explanation depth |
| POST | `/ai/lectures/:id/summarize` | Course access required | Get cached or newly generated lecture overview/concepts/definitions/takeaways/revision points |
| POST | `/ai/lectures/:id/generate-quiz` | Course instructor/admin | Generate an unpublished 5–10 question quiz draft |
| POST | `/ai/courses/:courseId/generate-quiz` | Course instructor/admin | Generate an unpublished quiz draft from completed indexed course materials without a lecture |
| PATCH | `/quizzes/:id` | Course instructor/admin | Edit generated questions and explicitly publish after review |
| POST | `/ai/modules/:id/flashcards` | Course access required | Generate and save module question/answer cards |
| GET | `/ai/modules/:id/flashcards` | Course access required | Read saved cards |
| PUT | `/ai/flashcards/:id/difficult` | Course access required | Toggle personal difficult marker |
| POST | `/ai/study-plan` | Student | Generate plan from goal/time and enrolled-course activity, quiz scores, progress and assignment deadlines |
| GET | `/ai/study-plan` | Student | Read current plan |
| PATCH | `/ai/study-plan/tasks/:taskId` | Student, own plan | Toggle task completion |

### Provider and Atlas setup

Set `AI_CHAT_PROVIDER=gemini`, `GEMINI_API_KEY`, `GEMINI_CHAT_MODEL` (default `gemini-3.5-flash-lite`), and `GEMINI_EMBEDDING_MODEL` (default `gemini-embedding-001`) in the backend environment. Gemini handles chat/RAG and embeddings; OpenAI and Anthropic are not required. Course citations still come only from retrieved, course-scoped material; generation/retrieval failures do not fabricate sourced answers. The frontend never receives provider keys. Invalid keys, quota/rate limits, unavailable models, and timeouts return distinct safe messages; one bounded retry is made only for transient network/server failures. AI tests install mock providers only in `NODE_ENV=test`.

Create an Atlas Vector Search index on the `documentchunks` collection with this definition (dimensions must match `AI_EMBEDDING_DIMENSIONS`; the default is 1536):

```json
{
  "fields": [
    { "type": "vector", "path": "embedding", "numDimensions": 1536, "similarity": "cosine" },
    { "type": "filter", "path": "courseId" },
    { "type": "filter", "path": "status" },
    { "type": "filter", "path": "embeddingSpace" }
  ]
}
```

Set the index name to `AI_VECTOR_INDEX`. Each vector is tagged with its model and dimension (for example `gemini-embedding-001:1536`); retrieval filters on this tag so vectors from different models are never compared. To migrate existing chunks, first update the Atlas index to include the `embeddingSpace` filter, run `npm --workspace backend run ai:reembed-gemini -- --dry-run`, then run `npm --workspace backend run ai:reembed-gemini`. The operation is resumable and updates vectors and their model tag together. If Gemini quota or another provider error interrupts it, it stops safely; rerun after the provider permits further requests. Chunks remain unavailable to Gemini retrieval until migrated. If Atlas search is not available, local development uses a bounded cosine fallback of 400 chunks within the requested course and embedding space only. This fallback is intended for small demos and must not be used as production-scale retrieval.

## Milestone 4 API

Admin routes require the `ADMIN` role. Community routes require sign-in and course access; notifications are private to the signed-in user.

| Method | Path | Purpose |
|---|---|---|
| GET | `/admin/overview` | Platform counts and recent activity |
| GET | `/admin/analytics?days=30` | Registrations, active users, enrollments, quiz and course analytics |
| GET | `/admin/users` | Search/filter/paginate users |
| GET/PATCH | `/admin/users/:id` | Read user activity or change role/status (self changes are blocked) |
| GET | `/admin/courses/pending` | Queue of courses requiring review |
| PATCH | `/admin/courses/:id/review` | Approve or reject; rejection requires a reason |
| GET | `/admin/courses/:id/history` | Review decision history |
| GET | `/admin/audit-logs` | Searchable audit events |
| POST | `/admin/notifications/platform` | Notify active learners and instructors |
| GET/POST | `/community/threads` | Read or create course discussions |
| GET/PATCH/DELETE | `/community/threads/:id` | Read, edit, or remove a discussion |
| POST | `/community/threads/:id/comments` | Add a reply or threaded comment |
| POST | `/community/threads/:id/report` | Report discussion content |
| GET/POST | `/community/announcements` | Read or publish course announcements |
| GET/PATCH | `/notifications` | List or update owned notifications |
| GET/PUT | `/notifications/preferences` | Read or update in-app/email preferences |

File uploads use the configured local or S3-compatible private storage adapter. `GET /files/:filename/signed-url` issues a short-lived S3 link after access checks; local storage continues to stream through the authenticated file endpoint.

### Certificates and scheduled reminders

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/certificates` | Student (own records), admin (paginated platform list) | List certificate metadata |
| GET | `/certificates/:id` | Owner or admin | Read a certificate record |
| GET | `/certificates/:id/download` | Owner or admin | Stream private PDF after authorization |
| POST | `/certificates/courses/:courseId/retry` | Enrolled student who completed all lectures | Retry a failed/pending PDF generation |
| PUT | `/notifications/preferences` | Signed in | Configure channels, event types, daily study reminder, local time, and IANA timezone |

Completion is determined by completed `LectureProgress` records versus the current number of course lectures. The unique `(student, course)` certificate index makes issuance idempotent. The PDF is written through the same local/S3 storage adapter and remains private behind the API.

The API process runs a one-minute reminder cycle after connecting to MongoDB. It sends assignment reminders within 24 hours and within one hour of the deadline, suppresses submitted work, and sends one daily study-plan reminder after the learner's chosen local time if today's tasks remain incomplete. MongoDB's unique notification `dedupeKey` prevents duplicate in-app reminders across retries or multiple API instances. Optional email uses a database-backed delivery state, atomic claim, bounded retry count, and backoff. A crash after an SMTP server accepts a message but before the status write can still cause an email retry; in-app events remain deduplicated. The worker is in-process and has no external queue dependency.

### Topic mastery and coding execution

Quiz questions accept optional `topic` (up to 80 characters, default `General`) and `difficulty`. Each submitted answer stores the topic value as it existed at submission. Topic accuracy combines objective quiz answers and judged coding submissions; accepted code is correct and wrong/runtime/compile/time-limit verdicts count as incorrect. Runner errors do not enter topic accuracy. Summaries are rebuilt idempotently from source attempt records. A topic is recommended for revision after three or more judged attempts with accuracy below 60%.

The code runner is never invoked in-process. `CODE_EXECUTION_ENABLED=false` keeps the workspace and problem catalog available but makes authenticated submissions return HTTP 503. When enabled, configure `CODE_RUNNER_URL` to a private HTTPS, authenticated, network-restricted Judge0 CE-compatible service with both `CODE_RUNNER_AUTH_TOKEN` and `CODE_RUNNER_AUTH_USER`. The API uses create-and-poll submission calls (not synchronous wait), sets execution limits, and withholds hidden test input/output. See the [Judge0 CE API documentation](https://ce.judge0.com/docs). Problem records allow at most 10 visible and 10 hidden cases, and code submission is limited to 30 requests per learner per 15-minute window.

Password reset stores only the token digest, uses a 30-minute default expiry (configurable), avoids disclosing whether an account exists when delivery is active, and allows five requests per 15 minutes per source IP. When `EMAIL_DELIVERY_ENABLED=false` or required SMTP configuration is absent, the request returns HTTP 503 with a clear message to contact support; no reset token is created and no email is claimed as sent. If a configured provider rejects a send, the token is deleted and the same non-enumerating response is returned. When enabled, SMTP host and sender are required in production. Reset links use `/reset-password?token=…` under the first configured `CLIENT_URL` origin. In-app notifications are independent of email delivery.
