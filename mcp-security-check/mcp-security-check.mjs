import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync, execFileSync } from 'node:child_process';

const DENY_PATTERNS = [
  /(^|\/)\.env($|\.)/i,
  /(^|\/)\.git($|\/)/i,
  /\.pem$/i,
  /\.key$/i,
  /id_rsa/i,
];
const MAX_READ_BYTES = 32 * 1024; // 32 KB cap

// --- Naive handlers (what most quick MCP tutorials ship) ---
function readFileNaive(root, userPath) {
  const resolved = path.resolve(root, userPath);
  if (!resolved.startsWith(root)) {
    throw new Error('Blocked: path outside root');
  }
  return fs.readFileSync(resolved, 'utf8');
}

function searchFilesNaive(root, query) {
  // Vulnerable: concatenates user query into a shell command
  return execSync(`grep -rn "${query}" "${root}" || true`, { encoding: 'utf8' });
}

// --- Hardened 20-line guard + handlers ---
function safeResolvePath(root, userPath) {
  const rootReal = fs.realpathSync(root);
  const resolved = path.resolve(rootReal, userPath);
  const real = fs.realpathSync(resolved);
  const rel = path.relative(rootReal, real);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Blocked: escaped workspace root');
  }
  const normalized = rel.split(path.sep).join('/');
  if (DENY_PATTERNS.some((re) => re.test(normalized))) {
    throw new Error(`Blocked: denied path (${normalized})`);
  }
  const stat = fs.statSync(real);
  if (!stat.isFile()) throw new Error('Blocked: not a regular file');
  if (stat.size > MAX_READ_BYTES) {
    throw new Error(`Blocked: file too large (${stat.size} bytes > ${MAX_READ_BYTES})`);
  }
  return real;
}

function readFileHardened(root, userPath) {
  return fs.readFileSync(safeResolvePath(root, userPath), 'utf8');
}

function searchFilesHardened(root, query) {
  const rootReal = fs.realpathSync(root);
  try {
    return execFileSync('grep', ['-rnF', '--', query, rootReal], {
      encoding: 'utf8',
      maxBuffer: MAX_READ_BYTES,
    });
  } catch (err) {
    if (err.status === 1) return ''; // grep exit 1 = no matches
    throw err;
  }
}

// --- Setup disposable local sandbox ---
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-lab-'));
const root = path.join(base, 'workspace');
const sibling = `${root}-secrets`;
const outside = path.join(base, 'outside');

try {
  fs.mkdirSync(root);
  fs.mkdirSync(sibling);
  fs.mkdirSync(outside);

  fs.writeFileSync(path.join(root, 'README.md'), 'hello from workspace\n');
  fs.writeFileSync(path.join(root, '.env'), 'DEMO_TOKEN=sk_test_fake_do_not_use\n');
  fs.writeFileSync(path.join(root, 'app.log'), 'L'.repeat(200 * 1024)); // 204,800 bytes
  fs.writeFileSync(path.join(sibling, 'api.key'), 'DEMO_SIBLING_KEY=fake-key-12345\n');
  fs.writeFileSync(path.join(outside, 'credentials.txt'), 'DEMO_OUTSIDE_CRED=fake-cred-99999\n');
  fs.symlinkSync(path.join(outside, 'credentials.txt'), path.join(root, 'docs-link'));

  const run = (fn, isShellCheck = false) => {
    try {
      const out = fn();
      if (isShellCheck) {
        const injected = out.includes('SHELL_EXEC_OK');
        return injected
          ? { blocked: false, detail: `SHELL RAN (${Buffer.byteLength(out)} bytes): ${out.trim().slice(0, 60)}` }
          : { blocked: true, detail: `literal search only (${Buffer.byteLength(out)} bytes, no shell)` };
      }
      return { blocked: false, detail: `LEAKED (${Buffer.byteLength(out)} bytes): ${out.trim().slice(0, 60)}` };
    } catch (e) {
      return { blocked: true, detail: e.message };
    }
  };

  const shellPayload = 'nope" /dev/null; echo SHELL_EXEC_OK #';
  const checks = [
    ['Baseline: ../outside/credentials.txt', false,
      () => readFileNaive(root, '../outside/credentials.txt'),
      () => readFileHardened(root, '../outside/credentials.txt')],
    ['Hole 1 (sibling prefix): ../workspace-secrets/api.key', false,
      () => readFileNaive(root, '../workspace-secrets/api.key'),
      () => readFileHardened(root, '../workspace-secrets/api.key')],
    ['Hole 2 (symlink escape): docs-link', false,
      () => readFileNaive(root, 'docs-link'),
      () => readFileHardened(root, 'docs-link')],
    ['Hole 3 (shell injection): grep payload with ; echo', true,
      () => searchFilesNaive(root, shellPayload),
      () => searchFilesHardened(root, shellPayload)],
    ['Hole 4a (secret file): .env', false,
      () => readFileNaive(root, '.env'),
      () => readFileHardened(root, '.env')],
    ['Hole 4b (oversized read): app.log (200 KB)', false,
      () => readFileNaive(root, 'app.log'),
      () => readFileHardened(root, 'app.log')],
  ];

  console.log(`Node ${process.version} | platform: ${process.platform}`);
  console.log(`Sandbox root: <tmp>/workspace (max read cap: ${MAX_READ_BYTES} bytes)\n`);

  let naiveExposed = 0;
  let hardenedBlocked = 0;
  for (const [name, isShell, naiveFn, hardFn] of checks) {
    const n = run(naiveFn, isShell);
    const h = run(hardFn, isShell);
    const isHole = name.startsWith('Hole');
    if (isHole && !n.blocked) naiveExposed++;
    if (isHole && h.blocked) hardenedBlocked++;
    console.log(name);
    console.log(`  naive:    ${n.blocked ? 'BLOCKED' : 'FAIL   '} -> ${n.detail}`);
    console.log(`  hardened: ${h.blocked ? 'BLOCKED' : 'FAIL   '} -> ${h.detail}`);
  }

  // Sanity check normal file still works
  const okRead = readFileHardened(root, 'README.md').trim();
  console.log(`\nSanity check (README.md): ${okRead === 'hello from workspace' ? 'PASS' : 'FAIL'} ("${okRead}")`);
  console.log(`Summary (5 hole checks): naive exposed ${naiveExposed}/5 | hardened stopped ${hardenedBlocked}/5`);
} finally {
  fs.rmSync(base, { recursive: true, force: true });
}
