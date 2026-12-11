'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SECURE_MKDIR = { recursive: true, mode: 0o700 };

/**
 * Per-user isolated persistence store (0700 directories):
 * - Atomic session JSON writes (.tmp + rename)
 * - Append-only JSONL task history
 * - Collision-free markdown answer archives
 */
function createStore(usersRoot) {
  const dirOf = (userId) => {
    const raw = userId === undefined || userId === null ? '' : String(userId);
    const name = raw === '' ? '_unknown' : raw.replace(/[^\w-]/g, '_');
    const dir = path.join(usersRoot, name);
    fs.mkdirSync(dir, SECURE_MKDIR);
    return dir;
  };

  return {
    dirOf,

    loadSessions(userId) {
      try {
        return JSON.parse(fs.readFileSync(path.join(dirOf(userId), 'sessions.json'), 'utf8'));
      } catch {
        return {};
      }
    },

    saveSessions(userId, sessions) {
      const file = path.join(dirOf(userId), 'sessions.json');
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(2).toString('hex')}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(sessions, null, 2) + '\n', { mode: 0o600 });
      fs.renameSync(tmp, file);
    },

    appendTask(userId, record) {
      fs.appendFileSync(
        path.join(dirOf(userId), 'tasks.jsonl'),
        JSON.stringify({ ts: new Date().toISOString(), ...record }) + '\n',
        { mode: 0o600 }
      );
    },

    recentTasks(userId, limit = 10) {
      if (!(limit > 0)) return [];
      try {
        const lines = fs
          .readFileSync(path.join(dirOf(userId), 'tasks.jsonl'), 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean);
        return lines
          .slice(-limit)
          .map((l) => {
            try { return JSON.parse(l); } catch { return null; }
          })
          .filter(Boolean);
      } catch {
        return [];
      }
    },

    saveAnswer(userId, { task, answer, repo, branch }) {
      const dir = path.join(dirOf(userId), 'answers');
      fs.mkdirSync(dir, SECURE_MKDIR);
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const stamp = `${String(d.getFullYear()).slice(-2)}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
      const rand = crypto.randomBytes(2).toString('hex');
      const slug = String(task || '').trim().slice(0, 16).replace(/[^\p{L}\p{N}-]+/gu, '-') || 'qa';
      const file = `${stamp}-${rand}-${slug}.md`;
      const content = `# ${task}\n\n- Repo: ${repo}\n- Branch: ${branch || '(read-only)'}\n- Time: ${d.toISOString()}\n\n## Answer\n\n${answer}\n`;
      const fullPath = path.join(dir, file);
      fs.writeFileSync(fullPath, content, { mode: 0o600 });
      return fullPath;
    },

    listAnswers(userId) {
      try {
        return fs.readdirSync(path.join(dirOf(userId), 'answers'))
          .filter((f) => f.endsWith('.md'))
          .sort()
          .reverse();
      } catch {
        return [];
      }
    },
  };
}

module.exports = { createStore };
