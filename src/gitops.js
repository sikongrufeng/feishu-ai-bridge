'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const SENSITIVE_PATTERNS = [
  /(^|\/)\.env($|\.)/i,
  /\.(pem|key|p12|pfx|jks)$/i,
  /(^|\/).*secret/i,
  /(^|\/)id_rsa/i,
  /(^|\/)credentials\.json$/i,
];

const IGNORED_SENSITIVE_CANDIDATES = ['.env', '.env.local', '.env.production'];

function git(repoPath, args, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd: repoPath, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(`git ${args[0]} failed: ${(stderr || err.message).trim()}`));
      } else {
        resolve(stdout);
      }
    });
  });
}

async function currentBranch(repoPath) {
  try {
    return (await git(repoPath, ['branch', '--show-current'])).trim() || null;
  } catch {
    return null;
  }
}

async function assertCleanWorktree(repoPath) {
  const out = await git(repoPath, ['status', '--porcelain']);
  if (out.trim()) {
    throw new Error('Working tree is not clean. Please commit or stash changes before running write tasks.');
  }
}

function makeBranchName(slug) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  const clean = String(slug || 'task')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20) || 'task';
  return `ai-bot/${stamp}-${clean}`;
}

async function createTaskBranch(repoPath, defaultBranch, slug) {
  const branch = makeBranchName(slug);
  await git(repoPath, ['checkout', '-B', branch, defaultBranch]);
  return branch;
}

async function diffStat(repoPath) {
  const out = await git(repoPath, ['diff', '--stat']);
  return out.trim();
}

function isSensitivePath(filePath) {
  return SENSITIVE_PATTERNS.some((re) => re.test(String(filePath || '')));
}

async function rollbackSensitiveEntry(repoPath, filePath, statusCode, rolled) {
  if (!isSensitivePath(filePath)) return;
  const x = statusCode[0] || ' ';
  const y = statusCode[1] || ' ';
  const abs = path.join(repoPath, filePath);
  if (x === '?' || y === '?' || x === 'A') {
    if (x === 'A') {
      await git(repoPath, ['rm', '-rf', '--cached', '--', filePath]).catch(() => {});
    }
    fs.rmSync(abs, { recursive: true, force: true });
  } else {
    await git(repoPath, ['checkout', 'HEAD', '--', filePath]).catch(() => {});
  }
  rolled.push(filePath);
}

/**
 * Post-run security guard: parses `git status --porcelain -z -uall` (safe for Unicode/spaces/renames)
 * and rolls back or removes any modified/created sensitive files, including .gitignore'd .env files.
 */
async function guardSensitiveFiles(repoPath) {
  const out = await git(repoPath, ['status', '--porcelain', '-z', '-uall']);
  const rolled = [];
  const entries = out.split('\0').filter((s) => s.length > 0);
  const STATUS_RE = /^([ MADRCU?!]{2}) /;
  let curStatus = '';

  for (const entry of entries) {
    const m = entry.match(STATUS_RE);
    if (m) {
      curStatus = m[1];
      await rollbackSensitiveEntry(repoPath, entry.slice(3), curStatus, rolled);
    } else {
      await rollbackSensitiveEntry(repoPath, entry, curStatus, rolled);
    }
  }

  for (const rel of IGNORED_SENSITIVE_CANDIDATES) {
    const abs = path.join(repoPath, rel);
    if (!fs.existsSync(abs)) continue;
    const ignored = await git(repoPath, ['check-ignore', '-q', rel]).then(() => true).catch(() => false);
    if (ignored) {
      fs.rmSync(abs, { recursive: true, force: true });
      rolled.push(rel);
    }
  }

  return rolled;
}

module.exports = {
  currentBranch,
  assertCleanWorktree,
  createTaskBranch,
  diffStat,
  guardSensitiveFiles,
  isSensitivePath,
};
