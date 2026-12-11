# feishu-ai-bridge

[![CI](https://github.com/sikongrufeng/feishu-ai-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/sikongrufeng/feishu-ai-bridge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/node-%3E%3D18.0.0-brightgreen.svg)](https://nodejs.org)

A production-oriented **Feishu / Lark WebSocket bridge** for AI coding CLIs (Claude Code, Codex CLI, or any `stream-json` compatible CLI agent), designed with defense-in-depth security, read/write lock concurrency, and thread-aware session continuity.

[中文文档](./README.zh-CN.md)

## Features

- **Zero Public Webhook Needed**: Uses Feishu/Lark official WebSocket long connection (`@larksuiteoapi/node-sdk`).
- **Role-Based Read/Write Isolation**:
  - `viewer` users run in strict read-only mode (`Read`, `Grep`, `Glob`, read-only `git` commands) without creating branches.
  - `dev` users can trigger code changes on isolated `ai-bot/*` branches with automatic clean-worktree enforcement and `git commit` / `git push` blocked at the tool layer.
- **Per-Repository RWLock & Isolated Pools**: Multiple read tasks execute concurrently on the same repository while write tasks acquire exclusive writer-preferred locks; global backpressure rejects overflow cleanly.
- **Defense-in-Depth Security**:
  - **Environment Sanitization**: Strips Feishu credentials before spawning child CLI processes and supports isolated `CLAUDE_CONFIG_DIR`.
  - **Outbound Redaction**: Masks `sk-*` keys, `Bearer` tokens, DSN passwords, JSON credentials, and host home paths, with chunk-boundary buffering (`tailMayContinue`) for streaming output.
  - **Post-Run Sensitive File Guard**: Parses `git status --porcelain -z -uall` (Unicode/rename safe) and rolls back or removes any modified/created `.env`, `*.pem`, or `*secret*` files—including `.gitignore`'d `.env` files.
  - **Prompt-Injection Isolation**: Escapes `</untrusted_data>` tags inside quoted/user payloads.
- **Thread-Aware Session Continuity**: Persists per-thread / per-user session IDs with atomic JSON writes and automatic self-healing when a resumed session expires.
- **Emergency Stop**: `stop` command kills the user's active CLI process group (`-pid`).

## Architecture

```mermaid
flowchart LR
  Feishu["Feishu / Lark WS"] --> Auth["Whitelist & Mention Gate"]
  Auth --> Parser["Command & Alias Parser"]
  Parser --> Chain["Per-User Serial Chain"]
  Chain --> Queue["TaskQueue (RWLock + Read/Write Pools)"]
  Queue --> Runner["CLI Runner (Sanitized Env + UTF-8 Stream)"]
  Runner --> Guard["Post-Run Sensitive File Guard"]
  Guard --> Redact["Credential Redaction & Archive"]
  Redact --> Feishu
```

## Quick Start

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Configure environment and access control**:
   ```bash
   cp .env.example .env
   cp config/users.example.json config/users.json
   cp config/repos.example.json config/repos.json
   ```
   Fill in `FEISHU_APP_ID`, `FEISHU_APP_SECRET`, allowed `users` / `chats` / `devs`, and your local repository paths.
3. **Run tests**:
   ```bash
   npm test
   ```
4. **Start the bridge**:
   ```bash
   npm start
   ```

## Commands

| Command | Description |
|---|---|
| `<alias> <task>` | Run a read-only investigation or (for `dev`) a branch-isolated code task |
| `status` | Show pending tasks per repository |
| `mytasks` | List your recent 10 tasks |
| `history <keyword>` | Search your task history |
| `stop` | Terminate your currently running AI CLI process group |

## License

[MIT](./LICENSE)
