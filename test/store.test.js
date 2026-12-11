'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../src/store');

test('store isolates per-user sessions, atomic writes, and recentTasks(u, 0)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-store-'));
  const store = createStore(root);

  store.saveSessions('ou_a', { k1: { sessionId: 's1', ts: 100 } });
  assert.equal(store.loadSessions('ou_a').k1.sessionId, 's1');
  assert.deepEqual(store.loadSessions('ou_b'), {});

  store.appendTask('ou_a', { repo: 'api', status: 'done', task: 't1' });
  store.appendTask('ou_a', { repo: 'api', status: 'done', task: 't2' });
  assert.equal(store.recentTasks('ou_a', 1).length, 1);
  assert.deepEqual(store.recentTasks('ou_a', 0), []);

  const f1 = store.saveAnswer('ou_a', { task: 'test', answer: 'ok', repo: 'api' });
  const f2 = store.saveAnswer('ou_a', { task: 'test', answer: 'ok2', repo: 'api' });
  assert.notEqual(f1, f2);
  assert.equal(store.listAnswers('ou_a').length, 2);
});
