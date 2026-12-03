import { defineConfig, devices } from '@playwright/test';

const e2eUri = process.env.E2E_MONGODB_URI || 'mongodb://127.0.0.1:27017/vertexlearn_e2e';
const parsed = new URL(e2eUri);
const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname) || dbName !== 'vertexlearn_e2e') {
  throw new Error('E2E tests require a local MongoDB database named exactly vertexlearn_e2e. Production or shared databases are refused.');
}

const accessSecret = 'vertexlearn-e2e-access-secret-32-characters';
const refreshSecret = 'vertexlearn-e2e-refresh-secret-32-characters';
const apiPort = Number(process.env.E2E_API_PORT || 4401);
const webPort = Number(process.env.E2E_WEB_PORT || 5174);
const apiBase = `http://127.0.0.1:${apiPort}/api/v1`;
const webBase = `http://127.0.0.1:${webPort}`;
const liveGemini = process.env.E2E_LIVE_GEMINI === 'true';
process.env.E2E_API_URL = apiBase;
const common = {
  baseURL: webBase,
  viewport: { width: 1440, height: 960 },
  trace: 'retain-on-failure' as const,
  screenshot: 'only-on-failure' as const,
  video: 'retain-on-failure' as const,
};

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  outputDir: './artifacts/e2e/results',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [['list'], ['html', { outputFolder: 'artifacts/e2e/report', open: 'never' }]],
  use: { ...common, actionTimeout: 10_000, navigationTimeout: 20_000 },
  projects: [
    { name: 'setup', testMatch: /setup\.e2e\.ts/ },
    { name: 'chromium-desktop', dependencies: ['setup'], testMatch: /journeys\.e2e\.ts/, use: { ...devices['Desktop Chrome'], ...common } },
    { name: 'chromium-mobile', dependencies: ['setup'], testMatch: /responsive\.e2e\.ts/, use: { ...common, ...devices['Pixel 7'], viewport: { width: 412, height: 915 } } },
    ...(liveGemini ? [{ name: 'chromium-live-rag', dependencies: ['setup'], testMatch: /ai-rag-live\.e2e\.ts/, use: { ...devices['Desktop Chrome'], ...common } }] : []),
  ],
  webServer: [
    {
      command: `npm --workspace backend run dev`,
      url: `${apiBase}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { NODE_ENV: 'test', PORT: String(apiPort), MONGODB_URI: e2eUri, JWT_ACCESS_SECRET: accessSecret, JWT_REFRESH_SECRET: refreshSecret, CLIENT_URL: webBase, AI_CHAT_ENABLED: liveGemini ? 'true' : 'false', STORAGE_DRIVER: 'local', CODE_RUNNER_URL: '', E2E_API_URL: apiBase },
    },
    {
      command: `npx vite frontend --config frontend/vite.config.ts --host 127.0.0.1 --port ${webPort} --strictPort`,
      url: webBase,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { NODE_ENV: 'test', VITE_API_BASE_URL: apiBase },
    },
  ],
});
