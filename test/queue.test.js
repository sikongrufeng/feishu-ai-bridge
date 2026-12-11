'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TaskQueue } = require('../src/queue');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('concurrent reads on the same key run in parallel and do not count as pending', async () => {
  const q = new TaskQueue(4, 10, { readPool: 4, writePool: 1 });
  let active = 0;
  let peak = 0;
  const run = () => q.enqueue('repo-a', async () => {
    active++;
    peak = Math.max(peak, active);
    await sleep(40);
    active--;
  }, { mode: 'read' });

  const t1 = run();
  const t2 = run();
  assert.deepEqual(q.status(), []);
  await Promise.all([t1.promise, t2.promise]);
  assert.equal(peak, 2);
});

test('writes on the same key are exclusive and report pending status', async () => {
  const q = new TaskQueue(2, 10);
  const order = [];
  const t1 = q.enqueue('repo-a', async () => {
    order.push('w1-start');
    await sleep(40);
    order.push('w1-end');
  }, { mode: 'write' });
  const t2 = q.enqueue('repo-a', async () => {
    order.push('w2-start');
    order.push('w2-end');
  }, { mode: 'write' });

  assert.deepEqual(q.status(), [{ key: 'repo-a', pending: 1 }]);
  await Promise.all([t1.promise, t2.promise]);
  assert.deepEqual(order, ['w1-start', 'w1-end', 'w2-start', 'w2-end']);
  assert.deepEqual(q.status(), []);
});

test('backpressure rejects when global waiting limit is reached', async () => {
  const q = new TaskQueue(1, 2);
  const t1 = q.enqueue('r', () => sleep(60), { mode: 'write' });
  const t2 = q.enqueue('r', () => sleep(10), { mode: 'write' });
  const t3 = q.enqueue('r', () => sleep(10), { mode: 'write' });
  assert.throws(() => q.enqueue('r', () => {}, { mode: 'write' }), /Queue is full/);
  await Promise.all([t1.promise, t2.promise, t3.promise]);
});
