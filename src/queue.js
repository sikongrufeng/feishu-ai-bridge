'use strict';

/**
 * Counting semaphore for bounded concurrency pools.
 */
class Semaphore {
  constructor(limit) {
    this.n = limit;
    this.waiters = [];
  }

  acquire() {
    if (this.n > 0) {
      this.n--;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  release() {
    const next = this.waiters.shift();
    if (next) next();
    else this.n++;
  }
}

/**
 * Per-key Read-Write Lock TaskQueue with isolated read/write concurrency pools
 * and global backpressure protection.
 *
 * - Read tasks on the same key run concurrently (bounded by readPool).
 * - Write tasks on the same key are exclusive and writer-preferred.
 * - Separate read/write semaphores prevent long write tasks from starving quick reads.
 * - Backpressure rejects immediately when global waiting count reaches maxWaiting.
 */
class TaskQueue {
  constructor(maxConcurrent = 3, maxWaiting = 12, { readPool = null, writePool = null } = {}) {
    this.readSem = new Semaphore(readPool ?? maxConcurrent);
    this.writeSem = new Semaphore(writePool ?? maxConcurrent);
    this.locks = new Map();
    this.lens = new Map();
    this.waiting = 0;
    this.maxWaiting = maxWaiting;
  }

  enqueue(key, fn, { mode = 'write' } = {}) {
    if (this.waiting >= this.maxWaiting) {
      throw new Error(`Queue is full (${this.maxWaiting} waiting). Please try again later.`);
    }

    const m = mode === 'read' ? 'read' : 'write';
    const sem = m === 'read' ? this.readSem : this.writeSem;
    let st = this.locks.get(key);
    if (!st) {
      st = { activeReads: 0, activeWrites: 0, waitingReaders: [], waitingWriters: [] };
      this.locks.set(key, st);
    }

    const position = (this.lens.get(key) || 0) + 1;
    this.lens.set(key, position);

    const lockFree = m === 'read'
      ? (st.activeWrites === 0 && st.waitingWriters.length === 0)
      : (st.activeWrites === 0 && st.activeReads === 0);

    const fast = lockFree && sem.n > 0;
    if (fast) {
      if (m === 'read') st.activeReads++;
      else st.activeWrites++;
      sem.n--;
    } else {
      this.waiting++;
    }

    const promise = (async () => {
      if (!fast) {
        await new Promise((go) => {
          if (m === 'read') {
            if (st.activeWrites === 0 && st.waitingWriters.length === 0) {
              st.activeReads++;
              go();
            } else {
              st.waitingReaders.push(go);
            }
          } else {
            if (st.activeWrites === 0 && st.activeReads === 0) {
              st.activeWrites++;
              go();
            } else {
              st.waitingWriters.push(go);
            }
          }
        });
        await sem.acquire();
        this.waiting--;
      }

      try {
        return await fn();
      } finally {
        if (m === 'read') st.activeReads--;
        else st.activeWrites--;

        if (st.activeReads === 0 && st.activeWrites === 0) {
          const nextWriter = st.waitingWriters.shift();
          if (nextWriter) {
            st.activeWrites++;
            nextWriter();
          } else {
            const readers = st.waitingReaders.splice(0);
            st.activeReads += readers.length;
            for (const r of readers) r();
          }
        }

        sem.release();
        const nextLen = (this.lens.get(key) || 1) - 1;
        if (nextLen <= 0) {
          this.lens.delete(key);
          this.locks.delete(key);
        } else {
          this.lens.set(key, nextLen);
        }
      }
    })();

    return { promise, position };
  }

  status() {
    const out = [];
    for (const [key, st] of this.locks) {
      const pending = st.waitingReaders.length + st.waitingWriters.length;
      if (pending > 0) out.push({ key, pending });
    }
    return out;
  }
}

module.exports = { TaskQueue };
