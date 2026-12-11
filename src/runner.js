'use strict';

const os = require('os');
const { spawn } = require('child_process');
const { sanitize } = require('./sanitize');

const READ_ONLY_TOOLS = [
  'Read', 'Grep', 'Glob',
  'Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)', 'Bash(git blame:*)',
];

const WRITE_TOOLS = [
  ...READ_ONLY_TOOLS,
  'Edit', 'Write',
];

const DISALLOWED_TOOLS = [
  'Bash(rm:*)', 'Bash(mv:*)', 'Bash(chmod:*)', 'Bash(chown:*)',
  'Bash(git push:*)', 'Bash(git commit:*)', 'Bash(git reset:*)', 'Bash(git clean:*)',
  'Bash(git checkout:*)', 'Bash(git merge:*)', 'Bash(git rebase:*)',
  'Bash(curl:*)', 'Bash(wget:*)', 'Bash(ssh:*)', 'Bash(scp:*)',
  'Read(**/.env*)', 'Edit(**/.env*)', 'Write(**/.env*)', 'Grep(**/.env*)',
  'Read(**/*secret*)', 'Edit(**/*secret*)', 'Write(**/*secret*)', 'Grep(**/*secret*)',
  'Read(**/*.pem)', 'Grep(**/*.pem)',
];

const activeChildren = new Set();
const userChildren = new Map();

function buildCleanEnv(env = process.env, configDir = process.env.AI_CONFIG_DIR) {
  const clean = { ...env };
  delete clean.FEISHU_APP_ID;
  delete clean.FEISHU_APP_SECRET;
  delete clean.FEISHU_BOT_OPEN_ID;
  if (configDir) {
    clean.CLAUDE_CONFIG_DIR = configDir.replace(/^~(?=\/|$)/, os.homedir());
  }
  return clean;
}

function buildCliArgs({ prompt, outputFormat = 'json', readOnly = false, resumeSessionId = null }) {
  const args = ['-p', prompt, '--output-format', outputFormat];
  if (outputFormat === 'stream-json') {
    args.push('--verbose', '--include-partial-messages');
  }
  if (resumeSessionId) {
    args.push('--resume', resumeSessionId);
  }
  const allowed = readOnly ? READ_ONLY_TOOLS : WRITE_TOOLS;
  args.push('--allowedTools', allowed.join(','));
  args.push('--disallowedTools', DISALLOWED_TOOLS.join(','));
  return args;
}

function registerChild(userId, child) {
  activeChildren.add(child);
  if (userId) {
    if (!userChildren.has(userId)) userChildren.set(userId, new Set());
    userChildren.get(userId).add(child);
  }
  const cleanup = () => {
    activeChildren.delete(child);
    if (userId && userChildren.has(userId)) {
      userChildren.get(userId).delete(child);
      if (userChildren.get(userId).size === 0) userChildren.delete(userId);
    }
  };
  child.on('close', cleanup);
  child.on('error', cleanup);
}

function killGroup(child) {
  try { process.kill(-child.pid, 'SIGKILL'); } catch {
    try { child.kill('SIGKILL'); } catch { /* already dead */ }
  }
}

function killUserChildren(userId) {
  const set = userChildren.get(userId);
  if (!set) return 0;
  let count = 0;
  for (const child of [...set]) {
    killGroup(child);
    count++;
  }
  return count;
}

function killAllChildren() {
  for (const child of [...activeChildren]) killGroup(child);
}

function isResumeFailure(err) {
  return /resume|session not found|no conversation found/i.test(String(err && err.message || ''));
}

function runCliStreamInner({
  repoPath,
  prompt,
  readOnly = false,
  resumeSessionId = null,
  timeoutMs = 20 * 60 * 1000,
  userId = null,
  onEvent = null,
  cliBin = process.env.AI_CLI_BIN || 'claude',
  env = process.env,
}) {
  return new Promise((resolve, reject) => {
    const args = buildCliArgs({ prompt, outputFormat: 'stream-json', readOnly, resumeSessionId });
    const child = spawn(cliBin, args, {
      cwd: repoPath,
      env: buildCleanEnv(env),
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    registerChild(userId, child);

    const TAIL_LIMIT = 64 * 1024;
    let stdoutTail = '';
    let stderr = '';
    let lineBuf = '';
    let result = null;
    let sessionId = null;
    let textAcc = '';
    let settled = false;

    const emit = (ev) => {
      if (settled || !onEvent) return;
      try { onEvent(ev); } catch { /* ignore listener errors */ }
    };

    const handleLine = (line) => {
      const s = line.trim();
      if (!s) return;
      let j;
      try { j = JSON.parse(s); } catch { return; }
      if (j.session_id) sessionId = j.session_id;
      if (j.type === 'stream_event' && j.event?.type === 'content_block_delta' && j.event.delta?.type === 'text_delta') {
        const delta = j.event.delta.text || '';
        if (delta) {
          textAcc += delta;
          emit({ kind: 'text', delta });
        }
      } else if (j.type === 'result') {
        result = j.result ?? textAcc;
      }
    };

    const timer = setTimeout(() => {
      settled = true;
      killGroup(child);
      reject(new Error(`Task timed out after ${Math.max(1, Math.round(timeoutMs / 60000))}m`));
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', (chunk) => {
      stdoutTail += chunk;
      if (stdoutTail.length > TAIL_LIMIT) stdoutTail = stdoutTail.slice(-TAIL_LIMIT);
      lineBuf += chunk;
      let idx;
      while ((idx = lineBuf.indexOf('\n')) >= 0) {
        handleLine(lineBuf.slice(0, idx));
        lineBuf = lineBuf.slice(idx + 1);
      }
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > TAIL_LIMIT) stderr = stderr.slice(-TAIL_LIMIT);
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Failed to spawn AI CLI: ${sanitize(err.message)}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      if (lineBuf.trim()) {
        handleLine(lineBuf);
        lineBuf = '';
      }
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        const detail = sanitize(stderr.trim() || stdoutTail.trim()).slice(0, 500);
        reject(new Error(`AI CLI exited with code ${code}: ${detail}`));
        return;
      }
      resolve({ result: result ?? textAcc, sessionId });
    });
  });
}

async function runCliStream(opts) {
  try {
    return await runCliStreamInner(opts);
  } catch (err) {
    if (opts.resumeSessionId && isResumeFailure(err)) {
      return await runCliStreamInner({ ...opts, resumeSessionId: null });
    }
    throw err;
  }
}

module.exports = {
  runCliStream,
  buildCleanEnv,
  buildCliArgs,
  killUserChildren,
  killAllChildren,
  READ_ONLY_TOOLS,
  WRITE_TOOLS,
  DISALLOWED_TOOLS,
};
