# Architecture

The repository is an npm workspace monorepo. `frontend` is a React + TypeScript + Vite SPA using React Router, Redux Toolkit for viewer state, TanStack Query for server state, Axios for API calls, Recharts, Tailwind, and Lucide. `backend` is a TypeScript Express API using Mongoose, Zod, JWT, bcryptjs, Helmet, CORS, Morgan, and express-rate-limit. `/api/v1` is the versioned REST root.

The frontend stores access and refresh tokens in local storage for this initial milestone. The access token is short lived; refresh tokens rotate on each refresh and only their SHA-256 digest is stored in the user record. Logout revokes the current refresh token. Production should prefer secure HttpOnly refresh-token cookies and CSRF protection. User roles are assigned only by admin operations; signup never accepts a role.

Course lifecycle: instructor creates a `PENDING` course; admin publishes or rejects it; the public catalog only queries `PUBLISHED`. Instructors can only edit their own courses. Student enrollment is unique by student/course. MongoDB is the source of dashboard counts and recommendations.

Local frontend requests use Vite's `/api` proxy to `localhost:4000`. Production needs a reverse proxy or configured frontend API base URL.

## AI tutor and learning services

Google Gemini Developer API is the sole cloud AI provider for tutor chat, course-grounded RAG, document embeddings, summaries, flashcards, quiz drafts, and study plans. The official `@google/genai` SDK is used server-side; `GEMINI_CHAT_MODEL` and `GEMINI_EMBEDDING_MODEL` select the models. OpenAI and Anthropic API keys are not required. Provider calls have bounded timeouts and a single retry only for transient network/server errors; quota and rate-limit errors are surfaced without retrying. Missing keys leave the application bootable and AI endpoints respond with setup guidance. The API applies a per-user request cap and validates structured output before saving. Tutor history reads return persisted messages without invoking a live model; message sends persist the learner request first and use a request ID to make retries idempotent.

Ingestion accepts PDF, TXT, and Markdown course files or readable lecture resources. It extracts text, normalizes and overlap-chunks it, embeds the chunks, and replaces previous chunks only after new vectors are ready. `DocumentSource` tracks pending/processing/completed/failed states. `DocumentChunk` stores course/module/lecture/resource IDs, source metadata, text, and embedding.

Retrieval uses MongoDB Atlas Vector Search (`course_chunks_vector` by default) with course ID, status, and embedding-space filters. `DocumentChunk.embeddingSpace` identifies the embedding model and vector dimensions; both query and document embeddings must use the same Gemini model and dimensions. The migration script re-embeds legacy chunks in resumable batches and updates each vector and tag atomically. If Atlas vector search is unavailable, local development uses cosine similarity over at most 400 completed chunks for the requested course and matching embedding space. That fallback is only for local development and small demonstrations.

The tutor verifies enrollment/course ownership, stores per-user course sessions, uses retrieved excerpts as untrusted data, and records citations with assistant messages. If retrieval finds no relevant excerpt, it returns an explicit insufficient-material response. Summaries, quiz drafts, flashcards, and study plans use only supplied lecture/course or actual learner records. AI quizzes are always drafts until an instructor reviews and publishes them.

Configure `AI_CHAT_PROVIDER=gemini`, `GEMINI_API_KEY`, `GEMINI_CHAT_MODEL`, `GEMINI_EMBEDDING_MODEL`, embedding dimensions, chunk sizing, and the vector index using `.env.example`. The API key remains backend-only. Google free-tier quotas and model availability are controlled by Google and may change. Atlas index setup and the resumable embedding migration are documented in `api-documentation.md` and `database-schema.md`. Local files remain in the existing private upload directory; production should use durable private object storage.

## Certificates and reminders

Course completion is based on persisted lecture progress. When all current course lectures are complete, the completion route idempotently creates a unique student/course certificate record and generates a landscape PDF. The PDF is stored using the private local/S3 storage adapter; authenticated download checks the certificate owner or admin role. Failed generation is recorded and can be retried without creating another certificate record.

After MongoDB connects and certificate/notification indexes are initialized, the API starts a one-minute in-process reminder cycle. It scans due assignments in bounded pages, excludes assignments already submitted by each learner, and emits unique 24-hour/1-hour events. Opted-in study reminders use incomplete plan tasks for the learner's local calendar day and chosen local time. Unique notification keys and atomic email-outbox claims make retries and multiple API instances safe from duplicate in-app messages. SMTP delivery uses bounded retries; as with typical SMTP, a process crash after remote acceptance but before the delivery-state update can cause an email to be retried.
