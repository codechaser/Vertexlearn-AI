import http from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';

const port = Number(process.env.PORT || 2359);
const pistonUrl = (process.env.PISTON_URL || 'http://piston:2000').replace(/\/$/, '');
const authToken = process.env.BRIDGE_AUTH_TOKEN || '';
const authUser = process.env.BRIDGE_AUTH_USER || '';
if (authToken.length < 32 || authUser.length < 16) {
  throw new Error('Bridge authentication secrets are missing or too short');
}

const languages = {
  63: { name: 'javascript', file: 'main.js' },
  71: { name: 'python', file: 'main.py' },
  54: { name: 'c++', file: 'main.cpp' },
  62: { name: 'java', file: 'Main.java' },
};
const results = new Map();
const json = (res, status, value) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
};
const safeEqual = (actual, expected) => {
  if (typeof actual !== 'string') return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};
const authorized = req => safeEqual(req.headers['x-auth-token'], authToken) && safeEqual(req.headers['x-auth-user'], authUser);

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw Object.assign(new Error('Request body too large'), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('Invalid JSON body'), { status: 400 }); }
}

function judgeStatus(result) {
  const compile = result?.compile;
  const run = result?.run;
  if (compile && (compile.status === 'TO' || compile.status === 'XX')) return { id: compile.status === 'TO' ? 5 : 13, description: compile.status === 'TO' ? 'Time Limit Exceeded' : 'Internal Error' };
  if (compile && (compile.code !== 0 || compile.status)) return { id: 6, description: 'Compilation Error' };
  if (!run) return { id: 13, description: 'Internal Error' };
  if (run.status === 'TO') return { id: 5, description: 'Time Limit Exceeded' };
  if (run.status === 'XX') return { id: 13, description: 'Internal Error' };
  if (run.status || run.code !== 0 || run.signal) return { id: 7, description: 'Runtime Error' };
  return { id: 3, description: 'Accepted' };
}

async function executeOnPiston(body, language) {
  const cpuSeconds = Number.isFinite(Number(body.cpu_time_limit)) ? Math.max(1, Math.min(3, Number(body.cpu_time_limit))) : 3;
  // Piston's default configured maximum wall timeout is 3 seconds.
  const wallSeconds = Number.isFinite(Number(body.wall_time_limit)) ? Math.max(1, Math.min(3, Number(body.wall_time_limit))) : 3;
  const memoryKb = Number.isFinite(Number(body.memory_limit)) ? Math.max(16_000, Math.min(128_000, Number(body.memory_limit))) : 128_000;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  try {
    const response = await fetch(`${pistonUrl}/api/v2/execute`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        language: language.name,
        version: '*',
        files: [{ name: language.file, content: body.source_code }],
        stdin: body.stdin || '',
        compile_timeout: 10_000,
        run_timeout: Math.round(wallSeconds * 1000),
        compile_cpu_time: 10_000,
        run_cpu_time: Math.round(cpuSeconds * 1000),
        compile_memory_limit: 512 * 1024 * 1024,
        run_memory_limit: memoryKb * 1024,
      }),
    });
    if (!response.ok) throw new Error(`Piston returned ${response.status}`);
    const result = await response.json();
    const status = judgeStatus(result);
    const run = result.run || {};
    const compile = result.compile || {};
    const wallMs = Number(run.wall_time || run.cpu_time || 0);
    return {
      status,
      stdout: run.stdout || '',
      stderr: run.stderr || '',
      compile_output: compile.stderr || compile.stdout || compile.message || '',
      time: Number.isFinite(wallMs) ? String(wallMs / 1000) : '0',
    };
  } finally { clearTimeout(timeout); }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { status: 'ok' });
  if (!authorized(req)) return json(res, 401, { error: 'Unauthorized' });

  if (req.method === 'POST' && url.pathname === '/submissions') {
    try {
      const body = await readJson(req);
      const language = languages[Number(body.language_id)];
      if (!language) return json(res, 400, { error: 'Unsupported language' });
      if (typeof body.source_code !== 'string' || !body.source_code.length || Buffer.byteLength(body.source_code) > 30_000) return json(res, 400, { error: 'Invalid source code' });
      if (typeof body.stdin !== 'string' || Buffer.byteLength(body.stdin) > 32_000) return json(res, 400, { error: 'Invalid standard input' });
      const token = randomUUID();
      const result = await executeOnPiston(body, language);
      results.set(token, { ...result, status: result.status });
      setTimeout(() => results.delete(token), 5 * 60_000).unref();
      return json(res, 201, { token, status: { id: 1, description: 'In Queue' } });
    } catch (error) {
      const status = Number(error?.status) || 503;
      return json(res, status, { error: status === 400 || status === 413 ? error.message : 'The isolated code runner is unavailable' });
    }
  }

  const match = req.method === 'GET' && url.pathname.match(/^\/submissions\/([0-9a-f-]+)$/i);
  if (match) {
    const result = results.get(match[1]);
    if (!result) return json(res, 404, { error: 'Submission not found or expired' });
    return json(res, 200, result);
  }
  return json(res, 404, { error: 'Route not found' });
});

server.listen(port, '0.0.0.0');
