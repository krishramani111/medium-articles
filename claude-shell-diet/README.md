# claude-shell-diet

Zero-dependency Node.js `PreToolUse` hook and reproducible benchmark for measuring and shrinking noisy terminal output in Claude Code sessions.

## Why this exists

Every raw `git diff`, `node --test`, `find .`, `git log`, or server log dump stays in your session context and gets re-read on every following turn until compaction. In our local benchmark on Node `v24.16.0`, six everyday developer commands produced **96,399 bytes (2,248 lines, ~24,068 estimated tokens)** raw and **8,561 bytes (154 lines, ~2,130 tokens)** after compaction: a **91.2% reduction**, while keeping every source diff hunk, failing test stack trace, error line, and non-zero exit code intact.

## Quick start (30 seconds)

Run the disposable before/after benchmark without touching any of your own repos:

```bash
node bench-shell-tax.mjs
```

## Wire into Claude Code (`.claude/settings.json`)

Copy `claude-shell-diet.mjs` into `.claude/hooks/claude-shell-diet.mjs` in your project (or `~/.claude/hooks/` globally), then add a `PreToolUse` matcher for `Bash`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "node .claude/hooks/claude-shell-diet.mjs --hook"
          }
        ]
      }
    ]
  }
}
```

## Safety design

- **Passes complex shell syntax straight through:** Any command using pipes (`|`), redirections (`>`, `<`), heredocs (`<<`), command substitution (`$()`), or chains (`&&`, `||`, `;`) is returned untouched so user pipelines never break.
- **Preserves `tool_input` fields:** Spreads all original keys (such as `timeout` and `description`) inside `hookSpecificOutput.updatedInput`.
- **Preserves exit codes:** Runs wrapped commands via base64 encoding (no shell-quoting glitches) and exits with the exact underlying process status code (`exit 1` stays `exit 1`).
- **Full raw log escape hatch:** Whenever output is trimmed, the complete untruncated stdout/stderr is saved under `/tmp/claude-shell-diet/` and printed in the footer line so Claude can inspect specific lines on demand.

## Tradeoffs

- Node startup adds roughly **40 to 51 ms** per wrapped command (measured on macOS, Node `v24.16.0`). If you want sub-10 ms native Rust startup and built-in parsers for 30+ CLIs, look at [rtk-ai/rtk](https://github.com/rtk-ai/rtk). Use `claude-shell-diet` when you want a single auditable, zero-dependency script you can read in three minutes and customize for your own repo.

## License

MIT
