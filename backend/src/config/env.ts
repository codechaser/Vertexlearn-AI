import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

// The documented .env.example lives at the monorepo root, while npm workspace
// scripts run the API with backend/ as cwd. Load root values in either case.
const workingDirectory = process.cwd();
const repositoryRoot = path.basename(workingDirectory).toLowerCase() === 'backend'
  ? path.dirname(workingDirectory)
  : workingDirectory;
for (const envPath of [path.join(repositoryRoot, '.env'), path.join(repositoryRoot, 'backend', '.env')]) {
  if (fs.existsSync(envPath)) dotenv.config({ path: envPath, override: false });
}

export const envSchema = z.object({
  NODE_ENV: z.enum(['development','test','production']).default('development'),
  PORT: z.coerce.number().default(4000),
  MONGODB_URI: z.string().default('mongodb://127.0.0.1:27017/vertexlearn'),
  JWT_ACCESS_SECRET: z.string().default('dev-access-secret-change-this'),
  JWT_REFRESH_SECRET: z.string().default('dev-refresh-secret-change-this'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL: z.string().default('7d'),
  CLIENT_URL: z.string().default('http://localhost:5173'),
  SEED_ADMIN_EMAIL: z.string().default('admin@vertexlearn.local'),
  SEED_ADMIN_PASSWORD: z.string().default('ChangeMe123!'),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_CHAT_MODEL: z.string().trim().min(1).default('gemini-3.5-flash-lite'),
  GEMINI_EMBEDDING_MODEL: z.string().trim().min(1).default('gemini-embedding-001'),
  AI_CHAT_PROVIDER: z.enum(['gemini']).default('gemini'),
  AI_CHAT_ENABLED: z.enum(['true', 'false']).default('true').transform(v => v === 'true'),
  EMAIL_DELIVERY_ENABLED: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
  CODE_EXECUTION_ENABLED: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
  AI_EMBEDDING_DIMENSIONS: z.coerce.number().int().min(128).max(3072).default(1536),
  AI_CHUNK_SIZE: z.coerce.number().int().min(200).max(5000).default(1000),
  AI_CHUNK_OVERLAP: z.coerce.number().int().min(0).max(1000).default(150),
  AI_VECTOR_INDEX: z.string().default('course_chunks_vector'),
  STORAGE_DRIVER: z.enum(['local','s3']).default('local'),
  S3_BUCKET: z.string().optional().default(''),
  S3_REGION: z.string().default('us-east-1'),
  S3_ENDPOINT: z.string().optional().default(''),
  S3_ACCESS_KEY_ID: z.string().optional().default(''),
  S3_SECRET_ACCESS_KEY: z.string().optional().default(''),
  S3_FORCE_PATH_STYLE: z.enum(['true','false']).default('false').transform(v=>v==='true'),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z.enum(['true','false']).default('false').transform(v=>v==='true'),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASSWORD: z.string().optional().default(''),
  SMTP_FROM: z.string().optional().default(''),
  PASSWORD_RESET_TOKEN_TTL_MINUTES: z.coerce.number().int().min(5).max(120).default(30),
  CODE_RUNNER_URL: z.string().url().or(z.literal('')).default(''),
  CODE_RUNNER_AUTH_TOKEN: z.string().optional().default(''),
  CODE_RUNNER_AUTH_USER: z.string().optional().default(''),
  CODE_RUNNER_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(15000),
}).refine(v => v.AI_CHUNK_OVERLAP < v.AI_CHUNK_SIZE, { path: ['AI_CHUNK_OVERLAP'], message: 'AI_CHUNK_OVERLAP must be smaller than AI_CHUNK_SIZE' })
  .refine(v => v.STORAGE_DRIVER !== 's3' || !!v.S3_BUCKET, { path: ['S3_BUCKET'], message: 'S3_BUCKET is required when STORAGE_DRIVER=s3' })
  .refine(v => v.NODE_ENV !== 'production' || !v.S3_ENDPOINT || v.S3_ENDPOINT.startsWith('https://'), { path: ['S3_ENDPOINT'], message: 'Production S3-compatible endpoints must use HTTPS' })
  .refine(v => v.NODE_ENV !== 'production' || (v.JWT_ACCESS_SECRET.length >= 32 && v.JWT_REFRESH_SECRET.length >= 32), { path: ['JWT_ACCESS_SECRET'], message: 'Production JWT secrets must each be at least 32 characters' })
  .refine(v => v.NODE_ENV !== 'production' || v.JWT_ACCESS_SECRET !== v.JWT_REFRESH_SECRET, { path: ['JWT_REFRESH_SECRET'], message: 'Production JWT access and refresh secrets must be different' })
  .refine(v => v.NODE_ENV !== 'production' || v.MONGODB_URI.startsWith('mongodb+srv://'), { path: ['MONGODB_URI'], message: 'Production MONGODB_URI must use a MongoDB Atlas SRV connection string' })
  .refine(v => v.NODE_ENV !== 'production' || v.CLIENT_URL.split(',').every(origin => { try { const url = new URL(origin.trim()); return url.protocol === 'https:' && url.origin === origin.trim(); } catch { return false; } }), { path: ['CLIENT_URL'], message: 'Production CLIENT_URL must contain exact HTTPS origins, comma-separated without paths or trailing slashes' })
  .refine(v => v.NODE_ENV !== 'production' || v.STORAGE_DRIVER === 's3', { path: ['STORAGE_DRIVER'], message: 'Production deployments require private S3-compatible storage' })
  .refine(v => v.NODE_ENV !== 'production' || !v.EMAIL_DELIVERY_ENABLED || (!!v.SMTP_HOST && !!v.SMTP_FROM), { path: ['SMTP_HOST'], message: 'Production email delivery requires SMTP_HOST and SMTP_FROM when EMAIL_DELIVERY_ENABLED=true' })
  .refine(v => v.NODE_ENV !== 'production' || !v.AI_CHAT_ENABLED || !!v.GEMINI_API_KEY, { path: ['GEMINI_API_KEY'], message: 'Production AI chat and course embeddings require GEMINI_API_KEY' })
  .refine(v => !v.CODE_EXECUTION_ENABLED || (v.CODE_RUNNER_URL.startsWith('https://') && !!v.CODE_RUNNER_AUTH_TOKEN && !!v.CODE_RUNNER_AUTH_USER), { path: ['CODE_RUNNER_URL'], message: 'Enabled code execution requires an authenticated HTTPS runner URL, token, and user' })
  .refine(v => !v.EMAIL_DELIVERY_ENABLED || (!!v.SMTP_USER === !!v.SMTP_PASSWORD), { path: ['SMTP_USER'], message: 'Configure both SMTP_USER and SMTP_PASSWORD, or neither for relay/IAM authentication' })
  .refine(v => v.NODE_ENV !== 'production' || (!!v.S3_ACCESS_KEY_ID === !!v.S3_SECRET_ACCESS_KEY), { path: ['S3_ACCESS_KEY_ID'], message: 'Configure both S3 access key fields, or neither when using workload identity' });
export const env = envSchema.parse(process.env);
