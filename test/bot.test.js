'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createBridge } = require('../src/bot');
const { TaskQueue } = require('../src/queue');
const { createStore } = require('../src/store');

function makeTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-bot-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'ci@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'CI'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'README.md'), '# demo\n');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });
  return dir;
}

test('bridge enforces group mention gate, thread session resume, and role-based readOnly', async () => {
  const repoPath = makeTempRepo();
  const storeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-u-'));
  const replies = [];
  const calls = [];
  const bridge = createBridge({
    queue: new TaskQueue(2, 10),
    store: createStore(storeRoot),
    usersConfig: { users: ['ou_v1'], chats: ['oc_g1'], devs: ['ou_dev'] },
    reposConfig: { aliases: { api: 'backend-api' }, repos: { 'backend-api': { path: repoPath, defaultBranch: 'main' } } },
    reply: async ({ text }) => { replies.push(text); },
    runEngine: async (opts) => {
      calls.push(opts);
      return { result: 'Done with sk-ant-secret123456', sessionId: 'sess-1' };
    },
    botOpenId: 'ou_bot',
  });

  // Group message without bot mention -> ignored
  await bridge.handleMessage({
    sender: { sender_id: { open_id: 'ou_v1' } },
    message: { chat_type: 'group', chat_id: 'oc_g1', message_id: 'm0', message_type: 'text', content: JSON.stringify({ text: 'api fix bug' }), mentions: [] },
  });
  assert.equal(calls.length, 0);

  // Round 1 in group with mention: viewer cannot write -> readOnly: true
  await bridge.handleMessage({
    sender: { sender_id: { open_id: 'ou_v1' } },
    message: {
      chat_type: 'group', chat_id: 'oc_g1', message_id: 'm1', message_type: 'text',
      content: JSON.stringify({ text: '@_user_1 api fix bug' }),
      mentions: [{ id: { open_id: 'ou_bot' } }],
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].readOnly, true);
  assert.ok(!replies[0].includes('sk-ant-'));

  // Round 2 in same thread (root_id = m1) -> resumes sess-1
  await bridge.handleMessage({
    sender: { sender_id: { open_id: 'ou_v1' } },
    message: {
      chat_type: 'group', chat_id: 'oc_g1', message_id: 'm2', root_id: 'm1', message_type: 'text',
      content: JSON.stringify({ text: '@_user_1 api explain more' }),
      mentions: [{ id: { open_id: 'ou_bot' } }],
    },
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].resumeSessionId, 'sess-1');
});
