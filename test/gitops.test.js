'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const gitops = require('../src/gitops');

function makeTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-git-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'ci@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'CI'], { cwd: dir });
  fs.writeFileSync(path.join(dir, '.gitignore'), '.env\n');
  fs.writeFileSync(path.join(dir, 'index.js'), 'console.log("ok");\n');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });
  return dir;
}

test('guardSensitiveFiles removes untracked, staged, and gitignored sensitive files', async () => {
  const repo = makeTempRepo();
  fs.writeFileSync(path.join(repo, '.env'), 'SECRET=123\n');
  fs.writeFileSync(path.join(repo, 'app_secret.txt'), 'token=abc\n');
  execFileSync('git', ['add', 'app_secret.txt'], { cwd: repo });

  const rolled = await gitops.guardSensitiveFiles(repo);
  assert.ok(rolled.includes('.env'));
  assert.ok(rolled.includes('app_secret.txt'));
  assert.equal(fs.existsSync(path.join(repo, '.env')), false);
  assert.equal(fs.existsSync(path.join(repo, 'app_secret.txt')), false);
});
