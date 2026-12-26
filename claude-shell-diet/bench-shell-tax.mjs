#!/usr/bin/env node
/**
 * bench-shell-tax.mjs
 * Creates a realistic disposable Node + git fixture repo in /tmp, runs 6 everyday
 * developer commands raw vs. through claude-shell-diet.mjs, and measures exact bytes,
 * lines, conservative token estimates (chars/4), wall-clock latency, hook safety
 * bypasses, and exit-code preservation.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { compactOutput, evaluateHookPayload } from './claude-shell-diet.mjs';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const DIET_SCRIPT = join(HERE, 'claude-shell-diet.mjs');
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;

function estTokens(str) {
  return Math.ceil(str.length / 4);
}

function buildFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'shell-diet-fixture-'));
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, 'test'), { recursive: true });
  mkdirSync(join(dir, 'logs'), { recursive: true });
  mkdirSync(join(dir, 'dist'), { recursive: true });

  // 1) Realistic node_modules tree (420 files across 35 packages)
  for (let p = 1; p <= 35; p++) {
    const pkgDir = join(dir, 'node_modules', `pkg-${String(p).padStart(2, '0')}`, 'lib');
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(join(dir, 'node_modules', `pkg-${String(p).padStart(2, '0')}`, 'package.json'), `{"name":"pkg-${p}","version":"1.0.0"}\n`);
    for (let f = 1; f <= 11; f++) {
      writeFileSync(join(pkgDir, `mod-${f}.js`), `export const v${f} = ${p * f};\n`);
    }
  }
  for (let d = 1; d <= 24; d++) {
    writeFileSync(join(dir, 'dist', `chunk-${d}.js`), `// compiled bundle chunk ${d}\n`);
  }

  // 2) App source files
  writeFileSync(
    join(dir, 'src', 'billing.js'),
    `export function applyDiscount(cents, percent) {\n  if (percent < 0 || percent > 100) throw new RangeError('Invalid discount');\n  return Math.round(cents * (1 - percent / 100));\n}\n\nexport function calcInvoiceTotal(items, taxRate = 0.08) {\n  const subtotal = items.reduce((sum, item) => sum + item.cents * item.qty, 0);\n  return Math.round(subtotal * (1 + taxRate));\n}\n`
  );
  writeFileSync(
    join(dir, 'src', 'auth.js'),
    `export function isTokenFresh(issuedAtMs, nowMs, ttlMs = 300_000) {\n  return nowMs - issuedAtMs < ttlMs;\n}\n`
  );

  // 3) Realistic package-lock.json (360 packages -> ~4000 lines, then modify 40 entries for diff)
  const makeLock = (verOffset) => {
    const packages = { '': { name: 'billing-api', version: '1.4.2' } };
    for (let i = 1; i <= 140; i++) {
      const minor = i <= 45 ? 2 + verOffset : 2;
      packages[`node_modules/dep-${String(i).padStart(3, '0')}`] = {
        version: `2.${minor}.${i % 9}`,
        resolved: `https://registry.npmjs.org/dep-${i}/-/dep-${i}-2.${minor}.${i % 9}.tgz`,
        integrity: `sha512-FAKEHASH${String(i).padStart(3, '0')}AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==`,
        engines: { node: '>=20' },
      };
    }
    return JSON.stringify({ name: 'billing-api', version: '1.4.2', lockfileVersion: 3, packages }, null, 2) + '\n';
  };
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'billing-api', type: 'module', scripts: { test: 'node --test' } }, null, 2) + '\n');
  writeFileSync(join(dir, 'package-lock.json'), makeLock(0));

  // 4) Real node --test suite: 43 passing tests + 2 real failing tests with stack traces
  const testLines = [
    `import test from 'node:test';`,
    `import assert from 'node:assert/strict';`,
    `import { applyDiscount, calcInvoiceTotal } from '../src/billing.js';`,
    `import { isTokenFresh } from '../src/auth.js';`,
  ];
  for (let i = 1; i <= 43; i++) {
    testLines.push(
      `test('billing rule #${String(i).padStart(2, '0')}: handles standard tier ${i} subtotal cleanly', () => {`,
      `  assert.equal(applyDiscount(${i * 100}, 10), ${i * 90});`,
      `});`
    );
  }
  testLines.push(
    `test('billing regression: rounds fractional cent tax deterministically', () => {`,
    `  assert.equal(calcInvoiceTotal([{ cents: 1999, qty: 3 }], 0.0825), 6491);`,
    `});`,
    `test('auth boundary: rejects token expired exactly at TTL millisecond', () => {`,
    `  assert.equal(isTokenFresh(1000, 301001, 300000), false);`,
    `  assert.equal(isTokenFresh(1000, 301000, 300000), true);`,
    `});`
  );
  writeFileSync(join(dir, 'test', 'billing.test.js'), testLines.join('\n') + '\n');

  // 5) Realistic server NDJSON/text log (185 repetitive healthchecks + 30 cache misses + 5 real errors)
  const logLines = [];
  for (let i = 1; i <= 185; i++) {
    const sec = String(i % 60).padStart(2, '0');
    const min = String(Math.floor(i / 60)).padStart(2, '0');
    logLines.push(`2026-12-25T09:${min}:${sec}.120Z INFO  [http] GET /healthz 200 OK req_h${1000 + i} 2.1ms`);
    if (i % 6 === 0) {
      logLines.push(`2026-12-25T09:${min}:${sec}.450Z WARN  [cache] miss key=tenant:pricing:v4 req_c${2000 + i} 14.8ms`);
    }
    if (i === 42) {
      logLines.push(`2026-12-25T09:00:42.811Z ERROR [stripe-webhook] Signature verification failed: timestamp outside tolerance (312s) req_err1`);
      logLines.push(`    at verifyHeader (src/webhooks/stripe.js:84:15)`);
    }
    if (i === 117) {
      logLines.push(`2026-12-25T09:01:57.204Z ERROR [db-pool] Connection timeout waiting for checkout_ledger lock after 5000ms req_err2`);
      logLines.push(`    at Pool.acquire (src/db/pool.js:119:11)`);
    }
    if (i === 170) {
      logLines.push(`2026-12-25T09:02:50.902Z ERROR [invoice-job] TypeError: Cannot read properties of undefined (reading 'currency') req_err3`);
    }
  }
  writeFileSync(join(dir, 'logs', 'server.log'), logLines.join('\n') + '\n');

  // 6) Realistic noisy ANSI linter/build log generator script
  const lintLines = [];
  for (let i = 1; i <= 12; i++) {
    lintLines.push(`\x1b[36mCompiling chunk ${i}/12...\x1b[0m\r\x1b[32m✔ Built chunk ${i}/12 in ${40 + i}ms\x1b[0m`);
  }
  for (let i = 1; i <= 58; i++) {
    lintLines.push(`\x1b[33mWARN\x1b[0m src/legacy/module_${(i % 10) + 1}.ts:${10 + i}:4  @typescript-eslint/no-explicit-any  Unexpected any. Specify a different type.`);
  }
  lintLines.push(`\x1b[31mERROR\x1b[0m src/billing.js:8:10  TS2345: Argument of type 'string' is not assignable to parameter of type 'number'.`);
  lintLines.push(`\x1b[31mERROR\x1b[0m src/auth.js:2:18  TS2304: Cannot find name 'DEFAULT_TTL'.`);
  lintLines.push(`\x1b[31mERROR\x1b[0m src/webhooks/stripe.js:84:15  TS18048: 'rawBody' is possibly 'undefined'.`);
  writeFileSync(join(dir, 'logs', 'build-lint.ansi.log'), lintLines.join('\n') + '\n');

  // 7) Initialize real git repo with 65 real commits, then modify src/billing.js + package-lock.json
  const git = (args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git(['init', '-q']);
  git(['config', 'user.email', 'dev@example.com']);
  git(['config', 'user.name', 'Bench Dev']);
  git(['add', 'package.json', 'package-lock.json', 'src', 'test']);
  git(['commit', '-q', '-m', 'chore: initial billing service setup']);

  for (let c = 2; c <= 65; c++) {
    writeFileSync(join(dir, 'src', 'changelog.txt'), `release build #${c}\n`, { flag: 'a' });
    git(['add', 'src/changelog.txt']);
    git(['commit', '-q', '-m', `feat(billing): routine commit #${c} updating retry metadata`]);
  }

  // Working tree diff: real 4-line fix in src/billing.js + realistic 45-package bump in package-lock.json
  writeFileSync(
    join(dir, 'src', 'billing.js'),
    `export function applyDiscount(cents, percent) {\n  if (percent < 0 || percent > 100) throw new RangeError('Invalid discount');\n  return Math.round(cents * (1 - percent / 100));\n}\n\nexport function calcInvoiceTotal(items, taxRate = 0.08) {\n  if (!Array.isArray(items) || items.length === 0) return 0;\n  const subtotal = items.reduce((sum, item) => sum + item.cents * item.qty, 0);\n  return Math.round(subtotal * (1 + taxRate));\n}\n`
  );
  writeFileSync(join(dir, 'package-lock.json'), makeLock(1));

  return dir;
}

const fixtureDir = buildFixture();
try {
  const cases = [
    { id: 'git-diff', label: 'git diff (src + lockfile)', cmd: 'git diff' },
    { id: 'node-test', label: 'node --test (43 pass, 2 fail)', cmd: 'node --test' },
    { id: 'find-tree', label: 'find . (with node_modules)', cmd: 'find .' },
    { id: 'git-log', label: 'git log (65 commits)', cmd: 'git log' },
    { id: 'server-log', label: 'cat logs/server.log', cmd: 'cat logs/server.log' },
    { id: 'build-ansi', label: 'cat logs/build-lint.ansi.log', cmd: 'cat logs/build-lint.ansi.log' },
  ];

  const rows = [];
  let totalRawBytes = 0;
  let totalSlimBytes = 0;
  let totalRawTokens = 0;
  let totalSlimTokens = 0;
  let totalAnsiBytes = 0;

  for (const tc of cases) {
    const t0 = performance.now();
    const rawRun = spawnSync('/bin/sh', ['-c', tc.cmd], { cwd: fixtureDir, encoding: 'utf8', maxBuffer: 25 * 1024 * 1024 });
    const rawMs = performance.now() - t0;
    const rawOut = `${rawRun.stdout || ''}${rawRun.stderr || ''}`;
    const rawExit = rawRun.status ?? 1;

    // Measure ANSI bytes in raw output
    const ansiBytes = Buffer.byteLength(rawOut, 'utf8') - Buffer.byteLength(rawOut.replace(ANSI_RE, ''), 'utf8');

    // Run through the actual --run CLI wrapper to measure real end-to-end latency + exit code fidelity
    const b64 = Buffer.from(tc.cmd, 'utf8').toString('base64');
    const t1 = performance.now();
    const wrapRun = spawnSync(process.execPath, [DIET_SCRIPT, '--run', '--', b64], {
      cwd: fixtureDir,
      encoding: 'utf8',
      maxBuffer: 25 * 1024 * 1024,
    });
    const wrapMs = performance.now() - t1;
    const slimOut = `${wrapRun.stdout || ''}${wrapRun.stderr || ''}`;
    const wrapExit = wrapRun.status ?? 1;

    const rawBytes = Buffer.byteLength(rawOut, 'utf8');
    const slimBytes = Buffer.byteLength(slimOut, 'utf8');
    const rawTok = estTokens(rawOut);
    const slimTok = estTokens(slimOut);
    const pctSaved = ((1 - slimTok / rawTok) * 100).toFixed(1);

    totalRawBytes += rawBytes;
    totalSlimBytes += slimBytes;
    totalRawTokens += rawTok;
    totalSlimTokens += slimTok;
    totalAnsiBytes += ansiBytes;

    rows.push({
      id: tc.id,
      label: tc.label,
      cmd: tc.cmd,
      rawLines: rawOut.split('\n').length,
      slimLines: slimOut.split('\n').length,
      rawBytes,
      slimBytes,
      ansiBytes,
      rawTok,
      slimTok,
      pctSaved: Number(pctSaved),
      rawExit,
      wrapExit,
      exitMatch: rawExit === wrapExit,
      rawMs: Number(rawMs.toFixed(1)),
      wrapMs: Number(wrapMs.toFixed(1)),
      overheadMs: Number((wrapMs - rawMs).toFixed(1)),
      slimPreview: slimOut.split('\n').slice(0, 12).join('\n'),
    });
  }

  // Test PreToolUse hook safety & contract
  const hookTests = [
    { name: 'target_git_diff', payload: { tool_name: 'Bash', tool_input: { command: 'git diff', timeout: 30000 } } },
    { name: 'pipe_bypass', payload: { tool_name: 'Bash', tool_input: { command: 'git diff | grep billing' } } },
    { name: 'redirect_bypass', payload: { tool_name: 'Bash', tool_input: { command: 'npm test > out.txt' } } },
    { name: 'chain_bypass', payload: { tool_name: 'Bash', tool_input: { command: 'npm test && git status' } } },
    { name: 'non_bash_bypass', payload: { tool_name: 'Read', tool_input: { file_path: 'src/billing.js' } } },
  ].map((t) => {
    const res = evaluateHookPayload(t.payload, DIET_SCRIPT);
    return {
      name: t.name,
      action: res.action,
      reason: res.reason,
      preservedTimeout: res.response?.hookSpecificOutput?.updatedInput?.timeout ?? null,
    };
  });

  // Measure real PreToolUse --hook subprocess execution via stdin/stdout
  const hookPayloadStr = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git diff', timeout: 30000 } });
  const tHook = performance.now();
  const hookProc = spawnSync(process.execPath, [DIET_SCRIPT, '--hook'], {
    input: hookPayloadStr,
    encoding: 'utf8',
  });
  const hookProcMs = Number((performance.now() - tHook).toFixed(1));
  const hookProcParsed = JSON.parse(hookProc.stdout.trim());

  // Multi-turn context cost math (25-turn coding session, commands run on average by turn 5 -> 20 cached re-reads)
  // Using Anthropic published Dec 2026 API rates: Opus 5.6 ($4/M input, $0.40/M cache read = 10%).
  const turnsReRead = 20;
  const rawEffectiveInputTok = totalRawTokens * (1 + turnsReRead);
  const slimEffectiveInputTok = totalSlimTokens * (1 + turnsReRead);
  const opusRawCost = (totalRawTokens / 1e6) * 4.0 + ((totalRawTokens * turnsReRead) / 1e6) * 0.4;
  const opusSlimCost = (totalSlimTokens / 1e6) * 4.0 + ((totalSlimTokens * turnsReRead) / 1e6) * 0.4;
  const opusUncachedRawCost = (rawEffectiveInputTok / 1e6) * 4.0;
  const opusUncachedSlimCost = (slimEffectiveInputTok / 1e6) * 4.0;

  const summary = {
    nodeVersion: process.version,
    platform: process.platform,
    hookSubprocessMs: hookProcMs,
    hookSubprocessEvent: hookProcParsed?.hookSpecificOutput?.hookEventName,
    hookSubprocessDecision: hookProcParsed?.hookSpecificOutput?.permissionDecision,
    hookSubprocessPreservedTimeout: hookProcParsed?.hookSpecificOutput?.updatedInput?.timeout,
    totalRawLines: rows.reduce((s, r) => s + r.rawLines, 0),
    totalSlimLines: rows.reduce((s, r) => s + r.slimLines, 0),
    totalRawBytes,
    totalSlimBytes,
    totalAnsiBytes,
    totalRawTokens,
    totalSlimTokens,
    overallSavedPct: Number(((1 - totalSlimTokens / totalRawTokens) * 100).toFixed(1)),
    turnsReRead,
    rawEffectiveInputTok,
    slimEffectiveInputTok,
    opusRawSessionUsd: Number(opusRawCost.toFixed(4)),
    opusSlimSessionUsd: Number(opusSlimCost.toFixed(4)),
    opusUncachedRawUsd: Number(opusUncachedRawCost.toFixed(4)),
    opusUncachedSlimUsd: Number(opusUncachedSlimCost.toFixed(4)),
    allExitCodesPreserved: rows.every((r) => r.exitMatch),
    rows,
    hookTests,
  };

  console.log(JSON.stringify(summary, null, 2));
} finally {
  rmSync(fixtureDir, { recursive: true, force: true });
}
