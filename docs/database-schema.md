# MongoDB schema (Milestone 1)

## User

`name`, unique lowercase `email`, bcrypt `password` (excluded from normal queries), enum `role` (`STUDENT`, `INSTRUCTOR`, `ADMIN`), `active`, optional `avatar`, and hidden `refreshTokenHash`. Timestamps enabled.

## Course

`title`, `description`, `category`, `difficulty`, optional thumbnail, instructor reference, embedded modules/lectures, moderation `status`, rejection reason, legacy rating field and enrollment count. Catalog and course detail ratings are calculated from visible `CourseStudentReview` records on read; the legacy course field is not treated as the review source of truth. Text index supports catalog search; status and instructor fields are indexed.

## Enrollment

References student and course, with progress and optional completion timestamp. Compound unique index `(student, course)` prevents duplicate enrollments.

## Embedded course content

Course `modules` and their `lectures` remain embedded subdocuments with stable MongoDB subdocument IDs, an array order, lecture title/description, up to ten learning objectives, duration/video URL, and supplementary resources. Learning objectives are stored as trimmed strings (up to 300 characters each) and are optional for backward compatibility. This extends the M1 representation without a data migration or parallel Module/Lecture collections. Module and lecture REST endpoints mutate these embedded arrays and keep their order. Lecture duration in course content is stored in minutes; playback progress is stored in seconds.

## Learning records

- `LectureProgress`: student/course/embedded lecture ID, resume position and duration in seconds, bounded accumulated watch seconds, completion flag and last-watch timestamp. Unique `(student, lectureId)` index.
- `Note` and `Bookmark`: student/course/lecture ownership, timestamp, body or label, and timestamps.
- `Assignment`: course/instructor references, optional `assignedStudents` references, title, instructions, deadline and resource metadata. An empty target list means all current and future course enrollees.
- `AssignmentSubmission`: assignment/course/student references, files or text, submitted/graded status, grade and feedback. Unique `(assignment, student)` index.
- `Quiz`: course/instructor references, optional `assignedStudents` references, duration, attempt policy, published state, and embedded typed questions/options/points/explanations. Empty targets mean all enrollees; explicit targets are validated against active course enrollments. Correct and accepted answers are excluded from normal queries.
- `QuizAttempt`: quiz/course/student references, start/expiry/submission times, response snapshots, per-question correctness/points, and total score.

Indexes cover course, student, lecture, assignment, quiz, and attempt lookups. Uploaded bytes are kept outside MongoDB in local development storage; only file metadata and protected file URLs are stored on the course/assignment/submission records.

## AI learning records

- `DocumentSource`: one course source record with optional embedded module/lecture/resource IDs, stable source key, title, ingestion status, error and timestamps. Unique `(courseId, sourceKey)` index.
- `DocumentChunk`: course/module/lecture/resource IDs, title, normalized chunk text, embedding, embedding-space tag (`<model>:<dimensions>`), chunk index, optional page/timestamp and status. Unique `(courseId, sourceKey, chunkIndex)` index. MongoDB Atlas vector index uses `embedding` with `AI_EMBEDDING_DIMENSIONS` (default 1536) and cosine similarity; `courseId`, `status`, and `embeddingSpace` are filter fields. Retrieval uses only the configured Gemini embedding space and never mixes legacy vectors with Gemini vectors.
- `TutorSession`: user/course ownership, title, Beginner/Intermediate/Advanced mode, and embedded user/assistant messages with source citations. Indexed by `(user, course, updatedAt)`.
- `Flashcard`: module ID, front/back, optional source lecture, and difficult-user IDs.
- `StudyPlan`: unique user, goal, available daily minutes, weekly targets, dated tasks, course refs, duration and completion timestamps.
- `AIUsage`: user, feature, token counts when available and 90-day TTL.

AI quiz metadata adds `sourceLectureId`, `aiGenerated`, per-question difficulty and source lecture ID. Generated questions are created with `published: false`. Correct and acceptable answers remain excluded from student quiz queries.

Large media belongs in private object storage via an adapter, not a normal MongoDB document. Local development fallback retrieval is bounded to 400 course chunks and is not a production search strategy.

### Embedding provider migration

The supported cloud embedding provider is Gemini `gemini-embedding-001`. Existing chunks created under another embedding model must be re-embedded before they are searchable in the Gemini retrieval path. After adding `embeddingSpace` to the Atlas Vector Search filter fields, preview the work with `npm --workspace backend run ai:reembed-gemini -- --dry-run` and execute it with `npm --workspace backend run ai:reembed-gemini`. The batch migration can be rerun safely after interruption; it updates a vector and its model/dimension tag together and does not fabricate missing vectors. Rebuild/recreate the Atlas index with the configured vector dimensions if those dimensions change. Never change the embedding model or dimensions while old and new vectors share a retrieval index without a corresponding migration.

## Milestone 4 platform records

- Community discussions, threaded comments, reports, announcements, read markers, and moderation state are stored in MongoDB with course and author references.
- Notifications and per-user notification preferences store delivery channels and read state. SMTP is optional and only sends when configured.
- Audit logs store admin actions with actor, entity, and JSON metadata. Platform activity records provide analytics and user activity timelines.
- Course review history stores admin decisions and remarks independently of the current course status.
- `CourseStudentReview` stores a student's 1–5 star rating, written review and moderation state. Unique `(course, student)` allows a single editable review per course; only visible reviews contribute to live catalog/detail aggregates. `CourseStudentReviewReport` stores reporter, reason, status and a unique `(review, reporter)` report.
- Uploaded files use local disk in development and an S3-compatible adapter in production. MongoDB keeps metadata and object keys; private S3 content is delivered using short-lived signed links or authenticated streams.

## Certificates and reminder delivery

- `Certificate`: student/course/instructor references, unique certificate ID and student/course pair, private storage key, issue date, generation state and bounded failure reason. The PDF is stored outside MongoDB.
- `Notification`: event body/read state (including `QUIZ_AVAILABLE`) plus an optional unique dedupe key, channel eligibility, and email outbox state/attempt timing. A sparse unique dedupe index is used for scheduled and certificate events; generic events can omit the key.
- `NotificationPreference`: user-level in-app/email channels, optional event-type allowlist, study-reminder opt-in, local reminder time, and validated IANA timezone.
- Course completion still uses enrollment progress and completed lecture records. Certificate issuance requires an enrollment, at least one lecture, and every lecture marked complete.

## Learning streak, badges and historical activity (Milestone 5)

- `LearningDay`: one unique `(user, localDate)` for each date on which the student completes a lecture or submits a quiz. The IANA timezone used for the date is retained on insert; later timezone changes affect future event dates and never rewrite recorded history. Repeated learning events update source labels without duplicating the day.
- `LearningStreak`: an idempotent derived current/longest streak snapshot with last active date. It is recalculated from `LearningDay` records when activity is added and when the student dashboard is read. Current streak runs through today or yesterday in the configured timezone; a missed local calendar day resets current streak to zero. Calendar dates are compared as UTC ordinals, which handles 23/25-hour DST days.
- `Badge`: seeded definitions (`first-course-completed`, `seven-day-streak`, `perfect-quiz`); `UserBadge` awards have unique `(user, badge)` and are safe to retry. Completion means an enrollment with `completedAt`; perfect quiz means a submitted attempt with score 100.
- `UserActivityEvent`: successful authenticated write actions (`POST`, `PUT`, `PATCH`, `DELETE`) with user, action, normalized path, exact timestamp and UTC day. Failed writes and all reads, polling, health checks, background work, authentication endpoints and notification-read operations are excluded. A unique `(user, day, action, path)` key prevents duplicate retries of the same daily action.
- `DailyActiveUser`: UTC-day unique rollup containing unique active-user count, event count and rollup timestamp. The existing scheduler refreshes the recent two-day window; admin reads also re-run a 90-day idempotent rollup. Events before tracking began are not reconstructed from `lastSeenAt`; the API exposes the earliest trustworthy date and returns null for earlier dates.


## Milestone 6 account, practice and mastery records

- `PasswordResetToken`: user reference, unique SHA-256 token digest, expiry timestamp with TTL index, and `usedAt`. Raw reset tokens are emailed and never stored. Reset endpoints atomically claim an unused, unexpired token before updating the password.
- `CodingProblem`: unique slug, title/statement/topic/difficulty/language set, language starter code, up to 10 visible and 10 hidden testcases, and publication flag. Hidden cases are excluded from list/detail responses. A text index supports title/statement/topic search.
- `CodeSubmission`: learner/problem refs, language, source code, verdict, passed/total counts, runtime and submit timestamp. Indexes support learner/problem verdict queries. Runner errors are retained for diagnosis but excluded from mastery accuracy.
- `TopicMastery`: unique `(user, topic)`, derived attempts/correct/accuracy/last-attempt summary rebuilt from quiz answers and judged code submissions. Source attempts remain canonical so the summary can be reconstructed.
- Quiz question subdocuments now include `topic` (default `General`) and difficulty. Quiz-attempt answer snapshots retain topic and correctness so later edits to quiz metadata do not rewrite earlier analytics.

Code execution is performed by an external Judge0-compatible sandbox. MongoDB stores submissions and problem cases, but the main API process never evaluates submitted source. The runner URL and credentials are deployment configuration, not database data.
