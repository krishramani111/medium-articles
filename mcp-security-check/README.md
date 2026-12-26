# mcp-security-check

A dependency-free Node.js script that tests a local file-reading / file-search MCP handler against five common security holes using disposable temp folders and fake demo secrets.

## Run it

Requires Node.js 18+ (tested on Node v24.16.0 on macOS).

```bash
node mcp-security-check.mjs
```

Everything is created under `os.tmpdir()` and deleted in a `finally` block when the script exits.

## What it checks

- **Baseline:** `../outside/credentials.txt` (blocked by both naive and hardened handlers)
- **Hole 1 (sibling prefix):** `../workspace-secrets/api.key` (fools `resolved.startsWith(root)`)
- **Hole 2 (symlink escape):** `docs-link -> outside/credentials.txt` (fools `path.resolve()`)
- **Hole 3 (shell injection):** crafted quote-and-semicolon query in `execSync('grep ...')` vs literal `execFileSync('grep', ['-rnF', '--', query, rootReal])`
- **Hole 4a (secret file):** reading `.env` inside the workspace
- **Hole 4b (oversized read):** reading a 200 KB `app.log` (capped at 32 KB in the hardened version)
- **Sanity check:** reading a normal `README.md` still works

## Swap in your own handler

Replace `readFileHardened` and `searchFilesHardened` in `mcp-security-check.mjs` with imports of your own MCP tool functions, then run `node mcp-security-check.mjs` in CI or before sharing an internal MCP server with teammates.

## Scope

Covers local stdio-style file servers on macOS/Linux. Remote HTTP/SSE servers also need authentication, rate limiting, and network isolation.
