# opus56-preflight

A dependency-free Node.js static scanner that flags six common breaking changes before you upgrade a project from Claude Opus 5.5 to `claude-opus-5-6`.

## Run it

Requires Node.js 18+ (tested on Node v24.16.0 on macOS).

```bash
# Built-in demo using disposable temp fixtures
node opus56-preflight.mjs --demo

# Scan your own repo (exits 2 if findings are reported, 0 if clean)
node opus56-preflight.mjs ./src
```

## What it flags

1. `OLD_MODEL_ID`: hardcoded `claude-opus-5-5` (or older Opus IDs)
2. `LEGACY_THINKING`: `budget_tokens` or `thinking.type` set to `enabled`/`disabled` (rejected with HTTP 400 on Opus 5.6; use `output_config.effort`)
3. `ZDR_RETENTION`: Zero Data Retention flags/headers (Opus 5.6 enforces 30-day retention by default unless approved for an enterprise ZDR exception)
4. `MUTATED_HISTORY`: in-place edits to earlier `messages[i]` turns
5. `CONTENT_ZERO_TEXT`: direct `content[0].text` indexing (misses text when thinking blocks precede it)
6. `UNGUARDED_JSON_PARSE`: `JSON.parse()` on model output without checking `stop_reason`
7. `MISSING_EFFORT`: file-level reminder when `claude-opus-5-6` is used without setting `effort` explicitly (defaults to `medium`)

## Scope

This is a regex-based static scanner meant as a fast first-pass checklist. It does not call the Anthropic API or validate live workspace policies.
