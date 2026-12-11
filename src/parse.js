'use strict';

const WRITE_RE = /\b(fix|refactor|implement|edit|modify|update|delete|remove|add)\b|修|改|加|删|写|补|重构|实现/i;
const READ_LEAD_RE = /^\s*(check|inspect|why|explain|analyze|review|查|看|为什么|为啥|审查|排查|检查|分析|定位|解释|核对)/i;
const EXEC_MARK_RE = /(please\s+fix|go\s+ahead|帮我|请你|麻烦|你来|替我|直接动手|改一下|修一下)/i;

/**
 * Parses incoming message text into structured commands or repository tasks.
 * Uses Object.hasOwn() to prevent prototype-pollution alias lookups (e.g. "toString").
 */
function parseMessage(text, config = { aliases: {}, repos: {} }) {
  const cleaned = String(text || '')
    .replace(/@_user_\d+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return { type: 'empty' };
  if (/^(status|状态)$/i.test(cleaned)) return { type: 'status' };
  if (/^(tasks|mytasks|我的任务)$/i.test(cleaned)) return { type: 'mytasks' };
  if (/^(stop|停|停止|取消)$/i.test(cleaned)) return { type: 'stop' };

  const histMatch = cleaned.match(/^(?:history|查历史)(?:\s+(.+))?$/i);
  if (histMatch && (cleaned.length <= 7 || /\s/.test(cleaned))) {
    return { type: 'history', keyword: histMatch[1] ? histMatch[1].trim() : null };
  }

  const [first, ...rest] = cleaned.split(' ');
  const aliases = config.aliases || {};
  const repos = config.repos || {};
  const aliasTarget = Object.hasOwn(aliases, first) ? aliases[first] : undefined;

  if (aliasTarget && Object.hasOwn(repos, aliasTarget)) {
    const repo = repos[aliasTarget];
    const taskText = rest.join(' ').trim();
    if (!taskText) return { type: 'empty' };
    return {
      type: 'task',
      alias: first,
      repoKey: aliasTarget,
      repoPath: repo.path,
      defaultBranch: repo.defaultBranch || 'main',
      taskText,
      rawText: cleaned,
    };
  }

  return {
    type: 'task',
    alias: null,
    repoKey: null,
    taskText: cleaned,
    rawText: cleaned,
  };
}

/**
 * Determines whether a task text intends to modify code (write) vs inspect (read).
 * Read-leading queries short-circuit to read unless an explicit execution marker is present.
 */
function taskNeedsWrite(text) {
  const s = String(text || '');
  if (READ_LEAD_RE.test(s) && !EXEC_MARK_RE.test(s)) return false;
  return WRITE_RE.test(s);
}

module.exports = { parseMessage, taskNeedsWrite };
