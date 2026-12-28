# Medium Articles: Companion Code & Kits

Single public repository for all reproducible scripts, benchmarks, hooks, and reader kits referenced in Medium engineering articles by [@krishramani111](https://medium.com/@krishramani111).

Each article lives in its own top-level folder so everything stays organized in one place.

## Articles & Kits

| Folder | Description | Article |
|---|---|---|
| [`dev-income-2027/`](./dev-income-2027/) | Zero-dependency Node.js 12-month & 24-month unit-economics simulator for 6 developer income streams in 2027 (fees, API COGS, churn, taxes) | [I Modeled 6 Developer Income Streams for 2027. Five Paid Under $9 an Hour in Year 1.](https://medium.com/@krishramani111/i-modeled-6-developer-income-streams-for-2027-five-paid-under-9-an-hour-in-year-1-aca7fa51b91e) |
| [`claude-shell-diet/`](./claude-shell-diet/) | Zero-dependency Claude Code `PreToolUse` hook and benchmark that cuts noisy shell output tokens by 91% | [Six Shell Commands Burned 24,068 Tokens in Claude Code. A Zero-Dependency Hook Cut It by 91%.](https://medium.com/@krishramani111/six-shell-commands-burned-24-068-tokens-in-claude-code-a-zero-dependency-hook-cut-it-by-91-62dfe6466785) |
| [`opus56-preflight/`](./opus56-preflight/) | Dependency-free Node.js preflight scanner for migrating codebases to Claude Opus 5.6 | [Claude Opus 5.6 Just Landed. 6 Things That Break If You Only Swap the Model ID.](https://medium.com/@krishramani111/claude-opus-5-6-just-landed-6-things-that-break-if-you-only-swap-the-model-id-72867198b85b) |
| [`mcp-security-check/`](./mcp-security-check/) | Dependency-free Node.js break-test harness for local MCP file and search handlers | [I Tried Breaking My Own Local MCP Server. 4 Holes Fell in 10 Minutes.](https://medium.com/@krishramani111/i-tried-breaking-my-own-local-mcp-server-4-holes-fell-in-10-minutes-00a434901b4c) |
| [`ai-agent-test-kit/codex-errors/`](./ai-agent-test-kit/codex-errors/) | Local reproduction script for 8 common Codex CLI errors | [Codex CLI Not Working? 8 Errors and the Exact Fix for Each](https://medium.com/@krishramani111/codex-cli-not-working-8-errors-and-the-exact-fix-for-each-4a302f72c57f) |
| [`ai-agent-test-kit/mcp-errors/`](./ai-agent-test-kit/mcp-errors/) | Local reproduction script for 7 Claude Code MCP connection errors | [Claude Code MCP Not Connecting? 7 Errors and the Exact Fix for Each](https://medium.com/@krishramani111/claude-code-mcp-not-connecting-7-errors-and-the-exact-fix-for-each-fbc31e9dd595) |
| [`ai-agent-test-kit/`](./ai-agent-test-kit/) | Hidden-test benchmark harness to compare AI coding agents (Claude Code vs Codex CLI) | [Your AI Coding Agent Says "All Tests Pass." Here's How to Check (Free Test Kit)](https://medium.com/@krishramani111/your-ai-coding-agent-says-all-tests-pass-heres-how-to-check-free-test-kit-45b782bb6573) |

## Usage

Clone once and open the folder for the article you are reading:

```bash
git clone https://github.com/krishramani111/medium-articles.git
cd medium-articles/<article-folder>
```

Each folder includes its own `README.md` with exact commands and prerequisites.

## License

MIT
