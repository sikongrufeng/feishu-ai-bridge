'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { TaskQueue } = require('./queue');
const { parseMessage, taskNeedsWrite } = require('./parse');
const { isAllowed, getRole } = require('./whitelist');
const { createStore } = require('./store');
const { sanitize, tailMayContinue, escapeUntrusted } = require('./sanitize');
const gitops = require('./gitops');
const { runCliStream, killUserChildren, killAllChildren } = require('./runner');

const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

function threadKeyOf(msg, senderId) {
  if (msg.chat_type === 'group') {
    return msg.root_id || msg.message_id || `${msg.chat_id}:${senderId}`;
  }
  return msg.root_id || `${msg.chat_id}:${senderId}`;
}

function createBridge({
  queue,
  store,
  usersConfig,
  reposConfig,
  reply,
  runEngine = runCliStream,
  killUserTasks = killUserChildren,
  botOpenId = null,
  extraSecrets = [],
}) {
  const userChains = new Map();

  function enqueueForUser(userId, taskFn) {
    const prev = userChains.get(userId) || Promise.resolve();
    const chain = prev.then(taskFn, taskFn);
    userChains.set(userId, chain);
    chain.finally(() => {
      if (userChains.get(userId) === chain) userChains.delete(userId);
    }).catch(() => {});
    return chain;
  }

  async function handleMessage(eventData) {
    const msg = eventData?.message;
    const senderId = eventData?.sender?.sender_id?.open_id || '';
    if (!msg || !senderId) return;

    const chatType = msg.chat_type;
    if (!isAllowed({ chatType, chatId: msg.chat_id, senderId }, usersConfig)) {
      return;
    }

    // Fail-closed group mention check: ignore group messages that do not mention this bot
    if (chatType === 'group') {
      const mentions = Array.isArray(msg.mentions) ? msg.mentions : [];
      if (!botOpenId || !mentions.some((m) => m?.id?.open_id === botOpenId)) {
        return;
      }
    }

    if (msg.message_type !== 'text') {
      await reply({ msg, text: 'Only text messages are supported in this bridge template.' });
      return;
    }

    let rawText = '';
    try { rawText = JSON.parse(msg.content || '{}').text || ''; } catch { rawText = ''; }
    const parsed = parseMessage(rawText, reposConfig);

    if (parsed.type === 'empty') {
      const aliases = Object.keys(reposConfig.aliases || {}).join(', ') || '(none)';
      await reply({ msg, text: `Usage: <repo-alias> <task> | status | mytasks | stop\nAvailable aliases: ${aliases}` });
      return;
    }

    if (parsed.type === 'status') {
      const st = queue.status();
      const text = st.length
        ? st.map((s) => `- ${s.key}: ${s.pending} pending`).join('\n')
        : 'Queue is idle.';
      await reply({ msg, text });
      return;
    }

    if (parsed.type === 'mytasks') {
      const list = store.recentTasks(senderId, 10);
      const text = list.length
        ? list.map((t, i) => `${i + 1}. [${t.status}] ${t.repo}: ${String(t.task || '').slice(0, 50)}`).join('\n')
        : 'No task history yet.';
      await reply({ msg, text });
      return;
    }

    if (parsed.type === 'stop') {
      const killed = killUserTasks(senderId);
      await reply({ msg, text: killed > 0 ? `Stopped ${killed} active task(s).` : 'No active tasks to stop.' });
      return;
    }

    if (parsed.type === 'history') {
      const kw = (parsed.keyword || '').toLowerCase();
      const list = store.recentTasks(senderId, 50)
        .filter((t) => !kw || String(t.task || '').toLowerCase().includes(kw))
        .slice(-10);
      const text = list.length
        ? list.map((t, i) => `${i + 1}. [${t.status}] ${t.repo}: ${String(t.task || '').slice(0, 50)}`).join('\n')
        : 'No matching history found.';
      await reply({ msg, text });
      return;
    }

    const role = getRole(senderId, usersConfig);
    const wantsWrite = parsed.repoKey ? taskNeedsWrite(parsed.taskText) : false;
    const mode = role === 'dev' && wantsWrite ? 'write' : 'read';
    const repoKey = parsed.repoKey || 'general';
    const repoPath = parsed.repoPath || os.tmpdir();
    const defaultBranch = parsed.defaultBranch || 'main';
    const cleanText = escapeUntrusted(parsed.taskText, 4000);

    await enqueueForUser(senderId, async () => {
      const tkey = `${threadKeyOf(msg, senderId)}:${repoKey}`;
      const sessions = store.loadSessions(senderId);
      let prev = sessions[tkey];
      if (prev && Date.now() - prev.ts > SESSION_TTL_MS) {
        delete sessions[tkey];
        store.saveSessions(senderId, sessions);
        prev = null;
      }

      const exec = async () => {
        let branch = null;
        if (mode === 'write') {
          await gitops.assertCleanWorktree(repoPath);
          branch = await gitops.createTaskBranch(repoPath, defaultBranch, cleanText.slice(0, 16));
        }

        store.appendTask(senderId, { repo: repoKey, branch, task: cleanText, status: 'started' });

        // Buffered streaming callback demonstrating tailMayContinue boundary protection
        let pending = '';
        const streamedChunks = [];
        const onEvent = (ev) => {
          if (ev.kind !== 'text') return;
          pending += ev.delta || '';
          if (pending.length >= 16 && !tailMayContinue(pending)) {
            streamedChunks.push(sanitize(pending, { extraSecrets }));
            pending = '';
          }
        };

        const res = await runEngine({
          repoPath,
          prompt: cleanText,
          readOnly: mode === 'read',
          resumeSessionId: prev?.sessionId || null,
          userId: senderId,
          onEvent,
        });

        if (pending) {
          streamedChunks.push(sanitize(pending, { extraSecrets }));
          pending = '';
        }

        if (res.sessionId) {
          const nextSessions = store.loadSessions(senderId);
          nextSessions[tkey] = { sessionId: res.sessionId, ts: Date.now() };
          store.saveSessions(senderId, nextSessions);
        }

        let suffix = '';
        if (mode === 'write') {
          const rolled = await gitops.guardSensitiveFiles(repoPath);
          const stat = await gitops.diffStat(repoPath);
          suffix = `\n\nBranch: ${branch}\n${stat ? `-- diff --stat --\n${stat}` : '(no file changes)'}`;
          if (rolled.length) suffix += `\n[guard] Rolled back sensitive file(s): ${rolled.join(', ')}`;
        }

        const finalBody = sanitize(`${res.result || streamedChunks.join('')}${suffix}`, { extraSecrets });
        const archivePath = store.saveAnswer(senderId, { task: cleanText, answer: finalBody, repo: repoKey, branch });
        store.appendTask(senderId, { repo: repoKey, branch, task: cleanText, status: 'done', answerFile: path.basename(archivePath) });
        await reply({ msg, text: finalBody });
      };

      try {
        const enq = queue.enqueue(repoKey, exec, { mode });
        await enq.promise;
      } catch (err) {
        const errMsg = sanitize(err.message || String(err), { extraSecrets });
        store.appendTask(senderId, { repo: repoKey, task: cleanText, status: 'failed', error: errMsg.slice(0, 200) });
        await reply({ msg, text: `Task failed: ${errMsg}` });
      }
    });
  }

  return { handleMessage };
}

function start() {
  require('dotenv').config();
  const lark = require('@larksuiteoapi/node-sdk');
  const root = path.join(__dirname, '..');
  const appId = process.env.FEISHU_APP_ID;
  const appSecret = process.env.FEISHU_APP_SECRET;
  if (!appId || !appSecret) {
    console.error('Missing FEISHU_APP_ID or FEISHU_APP_SECRET in .env');
    process.exit(1);
  }

  const usersConfig = JSON.parse(fs.readFileSync(path.join(root, 'config/users.json'), 'utf8'));
  const reposConfig = JSON.parse(fs.readFileSync(path.join(root, 'config/repos.json'), 'utf8'));
  const client = new lark.Client({ appId, appSecret, domain: lark.Domain.Feishu });
  const queue = new TaskQueue(3, Number(process.env.MAX_WAITING) || 12, {
    readPool: Number(process.env.MAX_READ_CONCURRENT) || 4,
    writePool: Number(process.env.MAX_WRITE_CONCURRENT) || 2,
  });
  const store = createStore(path.join(root, 'data/users'));

  const reply = async ({ msg, text }) => {
    await client.im.v1.message.reply({
      path: { message_id: msg.message_id },
      data: {
        msg_type: 'text',
        content: JSON.stringify({ text: String(text).slice(0, 9000) }),
        reply_in_thread: msg.chat_type === 'group',
      },
    });
  };

  const bridge = createBridge({
    queue,
    store,
    usersConfig,
    reposConfig,
    reply,
    botOpenId: process.env.FEISHU_BOT_OPEN_ID || null,
    extraSecrets: [appSecret],
  });

  const dispatcher = new lark.EventDispatcher({}).register({
    'im.message.receive_v1': (data) => bridge.handleMessage(data),
  });

  const wsClient = new lark.WSClient({ appId, appSecret, loggerLevel: lark.LoggerLevel.info });
  wsClient.start({ eventDispatcher: dispatcher });

  const shutdown = () => {
    killAllChildren();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) {
  start();
}

module.exports = { createBridge, threadKeyOf };
