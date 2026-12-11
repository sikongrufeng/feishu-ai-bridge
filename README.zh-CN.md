# feishu-ai-bridge

面向工程团队的 **飞书 / Lark ↔ AI CLI 编程助手桥接器**（适配 Claude Code 等流式 CLI 引擎），内置角色读写隔离、仓库读写锁并发调度、凭据脱敏、敏感文件回滚闸与群话题会话延续。

[English Documentation](./README.md)

## 核心特性

- **无需公网域名**：基于飞书官方 WebSocket 长连接（`@larksuiteoapi/node-sdk`），内网/本机直连即可运行。
- **角色与读写拆分**：
  - `viewer`（普通成员）：严格只读工具集（`Read`/`Grep`/`Glob`/只读 `git`），不建分支、不可改文件。
  - `dev`（管理员）：命中写意图时自动检查工作区干净并切出独立 `ai-bot/*` 分支改动，物理禁止 `git commit`/`git push`。
- **同仓读写锁 + 读写池隔离**：同一仓库允许多个只读排查并发执行，写任务独占且写者优先；全局背压保护防队列打爆。
- **纵深安全防线**：
  - **子进程环境净化**：spawn 前剥离飞书凭据，支持注入隔离 `CLAUDE_CONFIG_DIR`。
  - **出口脱敏与流式拆词缓冲**：统一遮蔽 `sk-*`、JSON 密码、`Bearer` Token、DSN 凭据与本机家目录路径，流式分片边界防拆词漏网。
  - **跑后敏感文件回滚闸**：基于 `git status --porcelain -z -uall` 解析（兼容中文名与 rename），自动回滚/清理被触碰的 `.env`、`*.pem`、`*secret*` 及被 `.gitignore` 忽略的敏感文件。
- **话题会话延续与急停**：按群话题根/私聊维度原子持久化会话 ID，`resume` 失效自动自愈重跑；支持 `stop` / `停` 按用户组杀活跃子进程。

## 快速开始

```bash
npm install
cp .env.example .env
cp config/users.example.json config/users.json
cp config/repos.example.json config/repos.json
npm test
npm start
```

## 常用指令

- `<仓别名> <问题描述>`：按仓库执行只读排查或（`dev`）改码任务
- `status` / `状态`：查看各仓库排队情况
- `mytasks` / `我的任务`：查看最近 10 条任务记录
- `history <关键词>` / `查历史 <关键词>`：检索历史任务
- `stop` / `停`：急停当前用户正在运行的引擎进程组

## 开源协议

[MIT](./LICENSE)
