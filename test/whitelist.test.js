'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isAllowed, getRole } = require('../src/whitelist');

const cfg = { users: ['ou_u1'], chats: ['oc_g1'], devs: ['ou_admin'] };

test('isAllowed enforces p2p user and group chat boundaries', () => {
  assert.equal(isAllowed({ chatType: 'p2p', chatId: 'oc_any', senderId: 'ou_u1' }, cfg), true);
  assert.equal(isAllowed({ chatType: 'p2p', chatId: 'oc_any', senderId: 'ou_x' }, cfg), false);
  assert.equal(isAllowed({ chatType: 'group', chatId: 'oc_g1', senderId: 'ou_anyone' }, cfg), true);
  assert.equal(isAllowed({ chatType: 'group', chatId: 'oc_g2', senderId: 'ou_u1' }, cfg), false);
  assert.equal(isAllowed({ chatType: 'p2p', chatId: 'oc_any', senderId: 'ou_u1' }, null), false);
});

test('getRole separates dev from viewer', () => {
  assert.equal(getRole('ou_admin', cfg), 'dev');
  assert.equal(getRole('ou_u1', cfg), 'viewer');
});
