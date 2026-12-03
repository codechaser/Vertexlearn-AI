import { execSync } from 'node:child_process';
import type { FullConfig } from '@playwright/test';

export default function globalSetup(_config: FullConfig) {
  const uri = process.env.E2E_MONGODB_URI || 'mongodb://127.0.0.1:27017/vertexlearn_e2e';
  execSync('npm run seed', {
    cwd: process.cwd(),
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_ENV: 'test',
      MONGODB_URI: uri,
      SEED_ADMIN_EMAIL: 'admin@vertexlearn.local',
      SEED_ADMIN_PASSWORD: 'ChangeMe123!',
      JWT_ACCESS_SECRET: 'vertexlearn-e2e-access-secret-32-characters',
      JWT_REFRESH_SECRET: 'vertexlearn-e2e-refresh-secret-32-characters',
    },
  });
}
