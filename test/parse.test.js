'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseMessage, taskNeedsWrite } = require('../src/parse');

const cfg = {
  aliases: { api: 'backend-api' },
  repos: { 'backend-api': { path: '/tmp/backend-api', defaultBranch: 'main' } },
};

test('parseMessage recognizes commands, aliases, and blocks prototype keys', () => {
  assert.deepEqual(parseMessage('  @_user_1   status ', cfg), { type: 'status' });
  assert.deepEqual(parseMessage('stop', cfg), { type: 'stop' });
  assert.deepEqual(parseMessage('history login', cfg), { type: 'history', keyword: 'login' });

  const t = parseMessage('api check slow query', cfg);
  assert.equal(t.type, 'task');
  assert.equal(t.repoKey, 'backend-api');
  assert.equal(t.taskText, 'check slow query');

  const proto = parseMessage('toString hello', cfg);
  assert.equal(proto.repoKey, null);
});

test('taskNeedsWrite distinguishes read-leading queries from code writes', () => {
  assert.equal(taskNeedsWrite('check why payment failed'), false);
  assert.equal(taskNeedsWrite('查一下为什么改了订单状态'), false);
  assert.equal(taskNeedsWrite('fix null pointer in OrderService'), true);
  assert.equal(taskNeedsWrite('帮我改一下这个 bug'), true);
});
