import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const pistonUrl = process.env.PISTON_TEST_URL || 'http://127.0.0.1:2000';
const bridgeUrl = process.env.BRIDGE_TEST_URL || 'http://127.0.0.1:2359';
const outcomes = [];

function pass(name, detail = '') {
  outcomes.push({ name, detail });
  console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`);
}

async function postPiston(language, source, options = {}) {
  const response = await fetch(`${pistonUrl}/api/v2/execute`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      language,
      version: '*',
      files: [{ name: language === 'java' ? 'Main.java' : `main.${language === 'javascript' ? 'js' : language === 'c++' ? 'cpp' : 'py'}`, content: source }],
      stdin: '',
      ...options,
    }),
  });
  const payload = await response.json().catch(() => null);
  assert.equal(response.status, 200, `Piston ${language} returned HTTP ${response.status}`);
  assert.ok(payload, `Piston ${language} returned invalid JSON`);
  return payload;
}

function assertAccepted(result, expected, name) {
  assert.ok(!result.compile || result.compile.code === 0, `${name} compilation failed: ${result.compile?.stderr || result.compile?.status || result.compile?.code}`);
  assert.equal(result.run?.code, 0, `${name} execution failed: ${result.run?.status || result.run?.stderr || result.run?.code}`);
  assert.equal(result.run?.status, null, `${name} execution status was ${result.run?.status}`);
  assert.equal(result.run?.stdout, expected);
  assert.equal(result.run?.stderr, '');
  assert.equal(result.run?.signal, null);
}

const runtimesResponse = await fetch(`${pistonUrl}/api/v2/runtimes`);
assert.equal(runtimesResponse.status, 200, 'Piston runtime list is unavailable');
const runtimes = await runtimesResponse.json();
const hasRuntime = (language, version) => runtimes.some(runtime => runtime.language === language && runtime.version === version);
assert.ok(hasRuntime('python', '3.12.0'), 'Python 3.12.0 is not registered');
assert.ok(hasRuntime('javascript', '24.24.0'), 'JavaScript/Node 24.24.0 is not registered');
assert.ok(hasRuntime('c++', '10.2.0'), 'C++/GCC 10.2.0 is not registered');
assert.ok(runtimes.some(runtime => runtime.language === 'java' && /^17\./.test(runtime.version)), 'OpenJDK 17 alternative is not registered');
pass('Piston runtime registration', 'Python 3.12.0, JavaScript 24.24.0, C++ 10.2.0, OpenJDK 17');

const languageTests = [
  ['python', 'python.py', 'ARM64_PYTHON_OK\n'],
  ['javascript', 'javascript.js', 'ARM64_NODE_OK\n'],
  ['c++', 'cpp.cpp', 'ARM64_CPP_OK\n'],
  ['java', 'Main.java', 'ARM64_JAVA_OK\n'],
];
for (const [language, filename, expected] of languageTests) {
  const source = await readFile(resolve(root, 'programs', filename), 'utf8');
  const result = await postPiston(language, source);
  assertAccepted(result, expected, language);
  pass(`Piston ${language} compile/execute`, `HTTP 200, stdout ${expected.trim()}`);
}

const uidProgram = 'import os; print("NON_ROOT_OK" if os.geteuid() != 0 else "ROOT_EXECUTION")';
const uidResult = await postPiston('python', uidProgram);
assertAccepted(uidResult, 'NON_ROOT_OK\n', 'non-root execution');
pass('Non-root sandbox execution');

const cpuResult = await postPiston('python', 'while True: pass', {
  run_cpu_time: 1000,
  run_timeout: 2500,
  run_memory_limit: 128 * 1024 * 1024,
});
assert.equal(cpuResult.run?.status, 'TO', `CPU-limit test did not time out: ${cpuResult.run?.status}`);
pass('CPU execution limit', `Isolate status ${cpuResult.run.status}`);

const wallResult = await postPiston('python', 'import time; time.sleep(5); print("LATE")', {
  run_cpu_time: 2500,
  run_timeout: 1000,
  run_memory_limit: 128 * 1024 * 1024,
});
assert.equal(wallResult.run?.status, 'TO', `Wall-time test did not time out: ${wallResult.run?.status}`);
pass('Wall-clock timeout', `Isolate status ${wallResult.run.status}`);

const memoryResult = await postPiston('python', 'data = bytearray(256 * 1024 * 1024); print("MEMORY_LIMIT_BYPASS")', {
  run_cpu_time: 2500,
  run_timeout: 2500,
  run_memory_limit: 32 * 1024 * 1024,
});
assert.ok(memoryResult.run?.status || memoryResult.run?.code !== 0, 'Memory-limit test unexpectedly completed successfully');
assert.ok(!memoryResult.run?.stdout?.includes('MEMORY_LIMIT_BYPASS'), 'Memory cap was bypassed');
pass('Memory limit', `Isolate status ${memoryResult.run.status || `exit ${memoryResult.run.code}`}`);

const networkProgram = [
  'import socket',
  'try:',
  '    socket.create_connection(("1.1.1.1", 53), timeout=1.5)',
  '    print("NETWORK_AVAILABLE")',
  'except OSError:',
  '    print("NETWORK_BLOCKED")',
].join('\n');
const networkResult = await postPiston('python', networkProgram, {
  run_cpu_time: 2500,
  run_timeout: 2500,
  run_memory_limit: 128 * 1024 * 1024,
});
assertAccepted(networkResult, 'NETWORK_BLOCKED\n', 'network isolation');
pass('Network isolation');

const fsProgram = [
  'from pathlib import Path',
  'try:',
  '    value = Path("/opt/arm64-host-sentinel").read_text()',
  '    print("HOST_FILESYSTEM_VISIBLE:" + value)',
  'except OSError:',
  '    print("FILESYSTEM_ISOLATED")',
].join('\n');
const fsResult = await postPiston('python', fsProgram);
assertAccepted(fsResult, 'FILESYSTEM_ISOLATED\n', 'filesystem isolation');
pass('Filesystem isolation');

const outputResult = await postPiston('python', 'print("X" * 70000)', {
  run_cpu_time: 2500,
  run_timeout: 2500,
  run_memory_limit: 128 * 1024 * 1024,
});
assert.equal(outputResult.run?.status, 'OL', `Output cap did not stop oversized output: ${outputResult.run?.status}`);
pass('Output-size limit', 'Piston status OL at 64 KiB');

const envPath = process.env.ARM64_ENV_FILE;
assert.ok(envPath, 'ARM64_ENV_FILE is not set');
const envText = await readFile(envPath, 'utf8');
const envValues = Object.fromEntries(envText.split(/\r?\n/).filter(Boolean).map(line => {
  const at = line.indexOf('=');
  return [line.slice(0, at), line.slice(at + 1)];
}));
const authUser = envValues.BRIDGE_AUTH_USER;
const authToken = envValues.BRIDGE_AUTH_TOKEN;
assert.ok(authUser && authToken && authUser.length >= 16 && authToken.length >= 32, 'Bridge test credentials are missing or too short');

const bridgeHealth = await fetch(`${bridgeUrl}/health`);
assert.equal(bridgeHealth.status, 200, 'Bridge health endpoint failed');
assert.equal((await bridgeHealth.json()).status, 'ok');
pass('Bridge health');

const submissionBody = {
  language_id: 71,
  source_code: 'print("ARM64_BRIDGE_OK")',
  stdin: '',
  cpu_time_limit: 2,
  wall_time_limit: 3,
  memory_limit: 128000,
};
const unauthorized = await fetch(`${bridgeUrl}/submissions`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(submissionBody),
});
assert.equal(unauthorized.status, 401, 'Bridge accepted a request without credentials');
pass('Bridge unauthorized request returns 401');

const bridgeHeaders = {
  'content-type': 'application/json',
  'x-auth-user': authUser,
  'x-auth-token': authToken,
};
const bridgeCases = [
  { language_id: 71, filename: 'python.py', expected: 'ARM64_PYTHON_OK\n' },
  { language_id: 63, filename: 'javascript.js', expected: 'ARM64_NODE_OK\n' },
  { language_id: 54, filename: 'cpp.cpp', expected: 'ARM64_CPP_OK\n' },
  { language_id: 62, filename: 'Main.java', expected: 'ARM64_JAVA_OK\n' },
];
for (const test of bridgeCases) {
  const source_code = await readFile(resolve(root, 'programs', test.filename), 'utf8');
  const submission = await fetch(`${bridgeUrl}/submissions`, {
    method: 'POST',
    headers: bridgeHeaders,
    body: JSON.stringify({ ...submissionBody, language_id: test.language_id, source_code }),
  });
  assert.equal(submission.status, 201, `Authenticated bridge POST (${test.language_id}) returned HTTP ${submission.status}`);
  const posted = await submission.json();
  assert.match(posted.token || '', /^[0-9a-f-]{36}$/i, 'Bridge submission token is malformed');
  assert.equal(posted.status?.id, 1, 'Bridge POST response status is not In Queue');

  const resultResponse = await fetch(`${bridgeUrl}/submissions/${posted.token}`, { headers: bridgeHeaders });
  assert.equal(resultResponse.status, 200, `Authenticated bridge GET (${test.language_id}) returned HTTP ${resultResponse.status}`);
  const bridgeResult = await resultResponse.json();
  assert.equal(bridgeResult.status?.id, 3, `Bridge status for language ${test.language_id} is not Accepted`);
  assert.equal(bridgeResult.stdout, test.expected);
  assert.equal(bridgeResult.stderr, '');
  pass(`Bridge language ID ${test.language_id}`, 'POST 201, GET 200, Accepted');
}

console.log(`Validated ${outcomes.length} ARM64 checks.`);
