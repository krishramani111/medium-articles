#!/usr/bin/env node
/**
 * claude-shell-diet.mjs
 * Zero-dependency Claude Code PreToolUse hook & shell output compactor.
 *
 * Usage:
 *   1) As a Claude Code PreToolUse hook (reads hook JSON on stdin, prints JSON on stdout):
 *        node claude-shell-diet.mjs --hook
 *   2) As a direct wrapper for any shell command:
 *        node claude-shell-diet.mjs --run -- <base64-encoded-command>
 *   3) Standalone stdin filter:
 *        <cmd> | node claude-shell-diet.mjs --filter "<command-hint>"
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF_PATH = resolve(fileURLToPath(import.meta.url));
const LOG_DIR = join(tmpdir(), 'claude-shell-diet');
const MAX_LINES = Number(process.env.SHELL_DIET_MAX_LINES || 120);

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;

// Shell constructs where wrapping would alter pipes, redirects, heredocs, or subshells.
const UNSAFE_SHELL_RE = /(\|\||&&|[|><;`]|<<|\$\(|^\s*(?:cd|export|unset|alias|source|\.)\b|\b(?:vim|nano|less|more|top|htop|ssh|man)\b)/;

// Commands that commonly dump noisy output into an agent's context window.
const TARGET_CMD_RE = /^\s*(?:git\s+(?:diff|log|status|show)\b|(?:npm|pnpm|yarn|bun)\s+(?:test|run\s+test|run\s+build|run\s+lint|ls|list)\b|node\s+--test\b|(?:npx\s+)?(?:vitest|jest|eslint|tsc|playwright)\b|pytest\b|cargo\s+test\b|go\s+test\b|find\b|ls\b|cat\b|tail\b|docker\s+logs\b)/;

const LOCKFILE_RE = /(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock|pubspec\.lock|Gemfile\.lock|composer\.lock)$/;
const NOISY_DIR_RE = /^(?:\.\/)?(node_modules|\.git|dist|build|\.next|coverage|target|\.venv|__pycache__)(?:\/|$)/;
const CRITICAL_LINE_RE = /\b(ERROR|FATAL|FAIL|FAILED|Exception|TypeError|ReferenceError|SyntaxError|AssertionError|ERR_|not ok\b|✖|✗|panic:|Traceback)\b/i;

export function stripAnsiAndSpinners(raw) {
  const noAnsi = raw.replace(ANSI_RE, '');
  // Resolve carriage-return spinner overwrites line by line.
  return noAnsi
    .split('\n')
    .map((line) => {
      if (!line.includes('\r')) return line;
      const parts = line.split('\r');
      for (let i = parts.length - 1; i >= 0; i--) {
        if (parts[i].trim().length > 0) return parts[i];
      }
      return '';
    })
    .join('\n');
}

function collapseLockfilesInDiff(text) {
  const chunks = text.split(/(?=^diff --git )/m);
  const out = [];
  for (const chunk of chunks) {
    if (!chunk.startsWith('diff --git ')) {
      out.push(chunk);
      continue;
    }
    const firstLine = chunk.split('\n', 1)[0];
    const match = firstLine.match(/^diff --git a\/(.+?) b\/(.+)$/);
    const filePath = match ? match[2] : '';
    if (LOCKFILE_RE.test(filePath)) {
      let added = 0;
      let removed = 0;
      for (const l of chunk.split('\n')) {
        if (l.startsWith('+') && !l.startsWith('+++')) added++;
        else if (l.startsWith('-') && !l.startsWith('---')) removed++;
      }
      out.push(`diff --git a/${filePath} b/${filePath}\n[collapsed lockfile diff: +${added}/-${removed} lines]\n`);
    } else {
      out.push(chunk);
    }
  }
  return out.join('');
}

function compactTestOutput(text) {
  const lines = text.split('\n');
  const kept = [];
  let passedCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    // Collapse passing TAP / node --test / vitest / jest lines, keep all failures & summaries.
    const isPassingLine =
      /^(?:ok \d+\b|✔|✓|PASS\s|\s*# Subtest:)/.test(trimmed) &&
      !CRITICAL_LINE_RE.test(trimmed);

    if (isPassingLine) {
      // Keep a `# Subtest:` header if its immediate next line is a failure.
      const next = (lines[i + 1] || '').trim();
      if (trimmed.startsWith('# Subtest:') && (next.startsWith('not ok') || next.startsWith('✖') || next.startsWith('FAIL'))) {
        kept.push(line);
      } else {
        passedCount++;
      }
      continue;
    }
    if (/^\s*duration_ms:/.test(line) && passedCount > 0 && !CRITICAL_LINE_RE.test(lines[i - 1] || '')) {
      continue;
    }
    if (trimmed === '---' || trimmed === '...') {
      // Keep YAML diagnostics only when near a failure.
      const prevFew = kept.slice(-4).join('\n');
      if (!CRITICAL_LINE_RE.test(prevFew) && !/failureType|code:|stack:/.test(lines[i + 1] || '')) {
        continue;
      }
    }
    kept.push(line);
  }

  if (passedCount > 0) {
    kept.unshift(`[collapsed ${passedCount} passing test/subtest lines; all failures and traces preserved]`);
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n');
}

function compactDirectoryListing(text) {
  const lines = text.split('\n');
  const noisyCounts = new Map();
  const kept = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(NOISY_DIR_RE);
    if (match) {
      const dir = match[1];
      noisyCounts.set(dir, (noisyCounts.get(dir) || 0) + 1);
    } else {
      kept.push(line);
    }
  }

  for (const [dir, count] of noisyCounts.entries()) {
    kept.push(`[collapsed ${dir}/: ${count} entries]`);
  }
  return kept.join('\n');
}

function compactGitLog(text) {
  const lines = text.split('\n');
  if (!/^commit [0-9a-f]{7,40}/m.test(text)) return text;

  const commits = [];
  let cur = null;
  for (const line of lines) {
    const m = line.match(/^commit ([0-9a-f]{7,40})/);
    if (m) {
      if (cur) commits.push(cur);
      cur = { hash: m[1].slice(0, 7), date: '', subject: '' };
      continue;
    }
    if (!cur) continue;
    if (line.startsWith('Date:')) {
      cur.date = line.replace('Date:', '').trim().slice(0, 16);
    } else if (!cur.subject && line.startsWith('    ') && line.trim()) {
      cur.subject = line.trim();
    }
  }
  if (cur) commits.push(cur);

  const head = commits.slice(0, 25).map((c) => `${c.hash} ${c.date} | ${c.subject}`);
  if (commits.length > 25) {
    head.push(`[... ${commits.length - 25} older commits collapsed]`);
  }
  return head.join('\n');
}

function deduplicateNoisyLines(text) {
  const lines = text.split('\n');
  const out = [];
  const counts = new Map();
  const firstSeen = new Map();
  const order = [];

  const normalize = (line) =>
    line
      .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, '<TS>')
      .replace(/\breq_[a-zA-Z0-9]+\b/g, 'req_<ID>')
      .replace(/\b\d+(?:\.\d+)?ms\b/g, '<N>ms')
      .replace(/:\d+:\d+\b/g, ':<L>:<C>');

  for (const line of lines) {
    if (!line.trim()) continue;
    if (CRITICAL_LINE_RE.test(line) || /^\s+at\s+/.test(line)) {
      order.push({ type: 'raw', line });
      continue;
    }
    const key = normalize(line);
    if (!counts.has(key)) {
      counts.set(key, 1);
      firstSeen.set(key, line);
      order.push({ type: 'dedup', key });
    } else {
      counts.set(key, counts.get(key) + 1);
    }
  }

  for (const item of order) {
    if (item.type === 'raw') {
      out.push(item.line);
    } else {
      const c = counts.get(item.key);
      const sample = firstSeen.get(item.key);
      out.push(c > 1 ? `[x${c}] ${sample}` : sample);
    }
  }
  return out.join('\n');
}

export function compactOutput(rawText, commandHint = '') {
  const clean = stripAnsiAndSpinners(rawText);
  const cmd = commandHint.trim();
  let result = clean;

  if (/^git\s+(?:diff|show)\b/.test(cmd)) {
    result = collapseLockfilesInDiff(result);
  } else if (/^git\s+log\b/.test(cmd)) {
    result = compactGitLog(result);
  } else if (/(?:node\s+--test|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test|vitest|jest|pytest|cargo\s+test|go\s+test)/.test(cmd)) {
    result = compactTestOutput(result);
  } else if (/^(?:find|ls)\b/.test(cmd)) {
    result = compactDirectoryListing(result);
  } else {
    result = deduplicateNoisyLines(result);
  }

  // Final safety cap while preserving head + tail (where summaries/errors live).
  const finalLines = result.split('\n');
  if (finalLines.length > MAX_LINES) {
    const headCount = Math.floor(MAX_LINES * 0.65);
    const tailCount = MAX_LINES - headCount;
    const omitted = finalLines.length - MAX_LINES;
    result = [
      ...finalLines.slice(0, headCount),
      `[... ${omitted} middle lines omitted ...]`,
      ...finalLines.slice(-tailCount),
    ].join('\n');
  }

  return result.trimEnd() + '\n';
}

export function evaluateHookPayload(payload, selfPath = SELF_PATH) {
  if (!payload || payload.tool_name !== 'Bash') {
    return { action: 'pass', reason: 'not_bash', response: {} };
  }
  const input = payload.tool_input || {};
  const cmd = typeof input.command === 'string' ? input.command.trim() : '';
  if (!cmd) {
    return { action: 'pass', reason: 'empty_command', response: {} };
  }
  if (cmd.includes('claude-shell-diet.mjs')) {
    return { action: 'pass', reason: 'already_wrapped', response: {} };
  }
  if (UNSAFE_SHELL_RE.test(cmd)) {
    return { action: 'pass', reason: 'complex_shell_bypass', response: {} };
  }
  if (!TARGET_CMD_RE.test(cmd)) {
    return { action: 'pass', reason: 'not_target_command', response: {} };
  }

  const encoded = Buffer.from(cmd, 'utf8').toString('base64');
  // Preserve every existing tool_input key (timeout, description, etc.) to avoid overwrite bugs.
  const updatedInput = {
    ...input,
    command: `node ${JSON.stringify(selfPath)} --run -- ${encoded}`,
  };

  return {
    action: 'rewrite',
    reason: 'compacted_target_command',
    response: {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        permissionDecisionReason: 'Compact noisy shell output via claude-shell-diet (raw saved to /tmp)',
        updatedInput,
      },
    },
  };
}

function saveRawLog(rawText, cmd) {
  mkdirSync(LOG_DIR, { recursive: true });
  const hash = createHash('sha1').update(`${Date.now()}:${cmd}`).digest('hex').slice(0, 8);
  const filePath = join(LOG_DIR, `${Date.now()}-${hash}.log`);
  writeFileSync(filePath, rawText, 'utf8');
  return filePath;
}

function runWrappedCommand(encodedCmd) {
  const cmd = Buffer.from(encodedCmd, 'base64').toString('utf8');
  const res = spawnSync('/bin/sh', ['-c', cmd], {
    encoding: 'utf8',
    maxBuffer: 25 * 1024 * 1024,
  });

  const combined = `${res.stdout || ''}${res.stderr || ''}`;
  const exitCode = typeof res.status === 'number' ? res.status : 1;

  if (!combined) {
    process.exit(exitCode);
  }

  const compacted = compactOutput(combined, cmd);
  const savedBytes = Buffer.byteLength(combined, 'utf8') - Buffer.byteLength(compacted, 'utf8');

  if (savedBytes > 256) {
    const rawPath = saveRawLog(combined, cmd);
    const rawLines = combined.split('\n').length;
    const outLines = compacted.split('\n').length;
    process.stdout.write(compacted);
    process.stdout.write(
      `[claude-shell-diet: ${rawLines} -> ${outLines} lines | saved ${savedBytes} B | exit ${exitCode} | full log: ${rawPath}]\n`
    );
  } else {
    process.stdout.write(combined);
  }

  // Always preserve the exact underlying exit code so agents detect build/test failures.
  process.exit(exitCode);
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

const isMain = process.argv[1] && resolve(process.argv[1]) === SELF_PATH;
if (isMain) {
  const mode = process.argv[2];
  if (mode === '--hook') {
    const raw = await readStdin();
    try {
      const payload = JSON.parse(raw);
      const result = evaluateHookPayload(payload);
      if (result.action === 'rewrite') {
        process.stdout.write(JSON.stringify(result.response) + '\n');
      }
    } catch {
      // Fail open on malformed hook input so normal commands never stall.
    }
  } else if (mode === '--run') {
    const sepIdx = process.argv.indexOf('--');
    const encoded = sepIdx >= 0 ? process.argv[sepIdx + 1] : process.argv[3];
    if (!encoded) {
      process.stderr.write('Usage: node claude-shell-diet.mjs --run -- <base64-command>\n');
      process.exit(2);
    }
    runWrappedCommand(encoded);
  } else if (mode === '--filter') {
    const hint = process.argv[3] || '';
    const raw = await readStdin();
    process.stdout.write(compactOutput(raw, hint));
  } else {
    process.stdout.write(
      'claude-shell-diet.mjs\n  --hook            Read Claude Code PreToolUse JSON from stdin\n  --run -- <b64>    Run base64-encoded command, compact output, preserve exit code\n  --filter <cmd>    Compact stdin using command-specific rules\n'
    );
  }
}
