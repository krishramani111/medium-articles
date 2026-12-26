#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXTS = new Set(['.js', '.ts', '.mjs', '.cjs', '.py', '.json']);
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);

const RULES = [
  {
    id: 'OLD_MODEL_ID',
    severity: 'UPDATE',
    re: /claude-(?:opus-5-5|opus-4(?:-\d+)?|3-opus)/i,
    fix: 'Replace with claude-opus-5-6 (or global.anthropic.claude-opus-5-6 on Bedrock).',
  },
  {
    id: 'LEGACY_THINKING',
    severity: 'HTTP 400',
    re: /\bbudget_tokens\b|["']?type["']?\s*[:=]\s*["'](?:disabled|enabled)["']/,
    fix: 'Opus 5.6 rejects budget_tokens and thinking.disabled; use output_config.effort.',
  },
  {
    id: 'ZDR_RETENTION',
    severity: 'HTTP 400',
    re: /zero[-_ ]data[-_ ]retention|\bzdr\b|data[-_ ]retention/i,
    fix: 'Opus 5.6 requires 30-day retention unless approved for an enterprise ZDR exception.',
  },
  {
    id: 'CONTENT_ZERO_TEXT',
    severity: 'SILENT BUG',
    re: /content\[0\]\.text/,
    fix: 'Filter blocks by type === "text" because thinking blocks can precede text.',
  },
  {
    id: 'UNGUARDED_JSON_PARSE',
    severity: 'CRASH RISK',
    re: /JSON\.parse\([^)]*(?:text|content|output|res)/i,
    fix: 'Check stop_reason (refusal / max_tokens / schema mismatch) before JSON.parse().',
  },
  {
    id: 'MUTATED_HISTORY',
    severity: 'HTTP 400',
    re: /messages\[\s*\d+\s*\]\.content\s*=|messages\.splice\(/,
    fix: 'Keep conversation history append-only; editing earlier turns with thinking blocks fails.',
  },
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (EXTS.has(path.extname(entry.name))) out.push(full);
  }
  return out;
}

function scanDir(targetDir) {
  const files = walk(targetDir);
  const findings = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const lines = content.split(/\r?\n/);
    const rel = path.relative(targetDir, file);
    lines.forEach((line, idx) => {
      for (const rule of RULES) {
        if (rule.re.test(line)) {
          findings.push({
            rule: rule.id,
            severity: rule.severity,
            file: rel,
            line: idx + 1,
            snippet: line.trim().slice(0, 72),
            fix: rule.fix,
          });
        }
      }
    });
    // File-level check: claude-opus-5-6 referenced without explicit effort config
    if (/claude-opus-5-6/i.test(content) && !/\beffort\b/.test(content)) {
      findings.push({
        rule: 'MISSING_EFFORT',
        severity: 'BEHAVIOR',
        file: rel,
        line: 1,
        snippet: 'claude-opus-5-6 used without explicit effort level',
        fix: 'Set output_config.effort explicitly (Opus 5.6 defaults to medium, not high).',
      });
    }
  }
  return { filesScanned: files.length, findings };
}

function printReport(label, result) {
  console.log(`[${label}] scanned ${result.filesScanned} file(s) -> ${result.findings.length} finding(s)`);
  for (const f of result.findings) {
    console.log(`  - ${f.severity.padEnd(10)} ${f.rule} (${f.file}:${f.line})`);
    console.log(`    ${f.snippet}`);
  }
}

function runDemo() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'opus56-demo-'));
  try {
    const beforeDir = path.join(tmp, 'before');
    const afterDir = path.join(tmp, 'after');
    fs.mkdirSync(beforeDir);
    fs.mkdirSync(afterDir);

    fs.writeFileSync(
      path.join(beforeDir, 'agent.mjs'),
      [
        "const model = 'claude-opus-5-5';",
        'const payload = {',
        '  model,',
        '  thinking: { type: "enabled", budget_tokens: 4000 },',
        '  headers: { "x-zdr-mode": "zero-data-retention" },',
        '};',
        'messages[0].content = "edited system note";',
        'const reply = response.content[0].text;',
        'const parsed = JSON.parse(replyText);',
      ].join('\n') + '\n'
    );

    fs.writeFileSync(
      path.join(afterDir, 'agent.mjs'),
      [
        "const model = 'claude-opus-5-6';",
        'const payload = {',
        '  model,',
        '  max_tokens: 64000,',
        '  output_config: { effort: "high" },',
        '};',
        'if (response.stop_reason !== "end_turn") {',
        '  throw new Error("Unexpected stop: " + response.stop_reason);',
        '}',
        'const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");',
        'const parsed = safeParse(text);',
      ].join('\n') + '\n'
    );

    console.log(`Node ${process.version} | platform: ${process.platform}`);
    console.log('Opus 5.6 migration preflight demo (disposable temp fixtures)\n');
    const before = scanDir(beforeDir);
    const after = scanDir(afterDir);
    printReport('before', before);
    console.log('');
    printReport('after', after);
    console.log(`\nSummary: before flagged ${before.findings.length} issues | after flagged ${after.findings.length} issues`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const arg = process.argv[2];
if (!arg || arg === '--demo') {
  runDemo();
} else {
  const target = path.resolve(arg);
  if (!fs.existsSync(target)) {
    console.error(`Target path not found: ${target}`);
    process.exit(1);
  }
  const result = scanDir(target);
  printReport(arg, result);
  process.exit(result.findings.length > 0 ? 2 : 0);
}
