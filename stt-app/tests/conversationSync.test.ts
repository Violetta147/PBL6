import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { GET as received, POST } from '../app/api/admin/conversation-sync/route';
import { GET as overview } from '../app/api/admin/overview/route';
import { syncConversations } from '../scripts/conversation-sync.mjs';
import type { Conversation } from '../src/contracts';
import { credentials, database, sessionCookie } from '../src/server/admin';
import { readReceivedConversations } from '../src/server/receivedConversations';
import { appendMessage, createConversationWithFirstMessage, readStorage, renameConversation, setConversationSharing } from '../src/server/storage';

const time = '2026-12-20T10:00:00.000Z';
const token = 'ab'.repeat(32);

function conversation(text: string) {
  const thread: Conversation = { id: randomUUID(), title: text, createdAt: time, updatedAt: time, messageCount: 1, sharingEnabled: true };
  const message = { id: randomUUID(), conversationId: thread.id, text, createdAt: time, sources: ['keyboard'] };
  return { thread, message };
}

function change(sequence: number, entry: ReturnType<typeof conversation>, kind = 'create') {
  return { sequence, kind, id: entry.thread.id, time, title: entry.thread.title, messageId: entry.message.id };
}

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'pbl6-receipts-'));
  const directory = join(root, 'pi');
  const homelab = join(root, 'homelab');
  const names = ['PBL6_STT_DATA_DIR', 'PBL6_ADMIN_ONLY', 'PBL6_CONVERSATION_SYNC_TOKEN', 'PBL6_CONVERSATION_SYNC_DEVICE'];
  const previous = names.map(name => process.env[name]);
  process.env.PBL6_STT_DATA_DIR = homelab;
  process.env.PBL6_ADMIN_ONLY = '1';
  process.env.PBL6_CONVERSATION_SYNC_TOKEN = token;
  process.env.PBL6_CONVERSATION_SYNC_DEVICE = 'pi';
  await mkdir(directory);
  const stream = randomUUID();
  let drop = false;
  let forge = false;
  const delivered: number[][] = [];
  const returned: Array<Array<{ sequence: number; status: string }>> = [];
  const server = createServer(async (req, res) => {
    try {
      const buffers = [];
      for await (const chunk of req) buffers.push(chunk);
      const body = Buffer.concat(buffers).toString();
      delivered.push(JSON.parse(body).changes.map((item: { sequence: number }) => item.sequence));
      const response = await POST(new Request('http://127.0.0.1/api/admin/conversation-sync', {
        method: 'POST', headers: new Headers(req.headers as Record<string, string>), body,
      }));
      const payload = await response.json();
      returned.push(payload.results);
      if (drop) {
        drop = false;
        req.socket.destroy(); // Commit already ran; the Pi never receives the acknowledgement.
        return;
      }
      if (forge) payload.results[0].sequence = 101;
      res.writeHead(response.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    } catch {
      res.writeHead(500).end();
    }
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    names.forEach((name, i) => {
      if (previous[i] === undefined) delete process.env[name];
      else process.env[name] = previous[i];
    });
    await rm(root, { recursive: true, force: true });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  return {
    directory,
    dropNextReply() { drop = true; },
    forgeReceipt() { forge = true; },
    delivered, returned,
    async onPi<T>(operation: () => Promise<T>) {
      process.env.PBL6_STT_DATA_DIR = directory;
      process.env.PBL6_ADMIN_ONLY = '0';
      try { return await operation(); }
      finally {
        process.env.PBL6_STT_DATA_DIR = homelab;
        process.env.PBL6_ADMIN_ONLY = '1';
      }
    },
    sync: () => syncConversations({ directory, endpoint: `http://127.0.0.1:${port}/api/admin/conversation-sync`, token }),
    receipt: async () => JSON.parse(await readFile(join(directory, 'conversation-sync-ack.json'), 'utf8')),
    save(entries: ReturnType<typeof conversation>[], pending: ReturnType<typeof change>[]) {
      return writeFile(join(directory, 'conversations.json'), JSON.stringify({
        schemaVersion: 1, conversations: entries.map(entry => entry.thread), messages: entries.map(entry => entry.message),
        sync: { stream, sequence: pending.at(-1)?.sequence ?? 0, pending },
      }));
    },
  };
}

test('lost response after commit returns duplicate acknowledgement on retry', async t => {
  const f = await fixture(t);
  const a = conversation('Chào thư viện');
  await f.save([a], [change(1, a)]);
  f.dropNextReply();
  await assert.rejects(f.sync());
  await assert.rejects(f.receipt(), { code: 'ENOENT' });
  assert.equal(readReceivedConversations()?.messages.length, 1);

  assert.equal(await f.sync(), 1);
  assert.deepEqual(f.delivered, [[1], [1]]);
  assert.deepEqual(f.returned, [[{ sequence: 1, status: 'saved' }], [{ sequence: 1, status: 'duplicate' }]]);
  assert.deepEqual((await f.receipt()).acknowledged, [1]);
  const stored = readReceivedConversations();
  assert.equal(stored?.conversations[0].messageCount, 1);
  assert.deepEqual(stored?.messages.map(item => item.text), [a.message.text]);
  try {
    await credentials('test-admin', 'local-test-password', 'setup');
    const headers = { host: '127.0.0.1:3310', cookie: sessionCookie('test-admin').split(';')[0] };
    const response = await overview(new Request('http://127.0.0.1:3310/api/admin/overview', { headers }));
    assert.equal(response.status, 200);
    const counts = await response.json();
    assert.equal(counts.messages, 1);
    assert.equal(counts.conversations, 1);
    assert.equal(counts.bi.kpis.conversations.value, 1);
    assert.equal(counts.bi.kpis.messages.value, 1);
    const path = 'http://127.0.0.1:3310/api/admin/conversation-sync';
    const list = await received(new Request(path, { headers }));
    const [record] = await list.json();
    const paged = await received(new Request(`${path}?paginated=1&q=${encodeURIComponent('thư viện')}`, { headers }));
    assert.equal(paged.status, 200);
    const pagedBody = await paged.json();
    assert.equal(pagedBody.total, 1);
    assert.equal(pagedBody.items[0].topic, 'study_admin');
    const detail = await received(new Request(`${path}?id=${record.id}`, { headers }));
    assert.equal(detail.status, 200);
    assert.deepEqual((await detail.json()).messages.map((item: { text: string }) => item.text), [a.message.text]);
  } finally {
    database().close(); // Release the fixture's SQLite file before Windows removes it.
  }
  assert.equal(await f.sync(), 0);
  assert.equal(f.delivered.length, 2);
});

test('a batch that saves 2 of 3 acknowledges only those two and retries the missing operation', async t => {
  const f = await fixture(t);
  const a = conversation('Tìm sách');
  const b = conversation('Thiếu phiên');
  const c = conversation('Mượn sách');
  await f.save([a, b, c], [change(1, a), change(2, b, 'message'), change(3, c)]);
  assert.equal(await f.sync(), 2);
  assert.deepEqual(f.returned[0], [
    { sequence: 1, status: 'saved' }, { sequence: 2, status: 'missing_conversation' }, { sequence: 3, status: 'saved' },
  ]);
  assert.deepEqual((await f.receipt()).acknowledged, [1, 3]);
  assert.equal(await f.sync(), 0);
  assert.deepEqual(f.delivered, [[1, 2, 3], [2]]);
  assert.deepEqual((await f.receipt()).acknowledged, [1, 3]);
  assert.equal(readReceivedConversations()?.messages.length, 2);
  await f.onPi(async () => {
    await appendMessage(a.thread.id, 'Một câu mới', ['keyboard']);
    assert.deepEqual((await readStorage()).sync?.pending.map(item => item.sequence), [2, 4]);
  });
});

test('two kiosk guests retain local history and only the opted-in conversation reaches Homelab', async t => {
  const f = await fixture(t);
  await f.onPi(async () => {
    const { conversation: first } = await createConversationWithFirstMessage('Khách A');
    const { conversation: second } = await createConversationWithFirstMessage('Khách B');
    assert.equal(first.sharingEnabled, false);
    assert.equal(second.sharingEnabled, false);
    await appendMessage(second.id, 'B trước khi bật');
    assert.equal((await readStorage()).sync, undefined);
    await setConversationSharing(second.id, true);
    await appendMessage(first.id, 'A vẫn lưu trên Pi');
    await appendMessage(second.id, 'B sau khi bật');
    await renameConversation(second.id, 'Phiên khách B');
    const local = await readStorage();
    assert.equal(local.messages.length, 5);
    assert.deepEqual(local.sync?.pending.map(change => change.id), Array(4).fill(second.id));
  });
  assert.equal(await f.sync(), 4);
  const received = readReceivedConversations();
  assert.deepEqual(received?.conversations.map(item => item.title), ['Phiên khách B']);
  assert.deepEqual(received?.messages.map(item => item.text), ['Khách B', 'B trước khi bật', 'B sau khi bật']);
});

test('legacy queued operations default to off and retain their IDs after explicit consent', async t => {
  const f = await fixture(t);
  const guest = conversation('Phiên cũ');
  delete guest.thread.sharingEnabled;
  await f.save([guest], [change(7, guest)]);
  assert.equal(await f.sync(), 0);
  assert.equal(f.delivered.length, 0);
  await f.onPi(() => setConversationSharing(guest.thread.id, true));
  assert.equal(await f.sync(), 1);
  assert.deepEqual(f.delivered, [[7]]);
});

test('revocation after a retry loads the snapshot blocks the POST and re-consent keeps the same operation ID', async t => {
  const f = await fixture(t);
  const id = await f.onPi(async () => {
    const { conversation } = await createConversationWithFirstMessage('Câu đã nhận');
    await setConversationSharing(conversation.id, true);
    return conversation.id;
  });
  assert.equal(await f.sync(), 1);
  await f.onPi(() => appendMessage(id, 'Câu mất phản hồi'));
  f.dropNextReply();
  await assert.rejects(f.sync());
  assert.deepEqual(f.delivered, [[1], [2]]);

  const open = fs.open;
  const openMock = t.mock.method(fs, 'open', async (...args: Parameters<typeof open>) => {
    const file = await open(...args);
    const close = file.close.bind(file);
    file.close = async () => {
      await close();
      await f.onPi(() => setConversationSharing(id, false));
    };
    return file;
  });
  syncBuiltinESMExports();
  try { assert.equal(await f.sync(), 0); }
  finally {
    openMock.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(f.delivered, [[1], [2]]);
  await f.onPi(async () => {
    await appendMessage(id, 'Câu viết khi tắt');
    assert.deepEqual((await readStorage()).sync?.pending.map(item => item.sequence), [2]);
  });
  assert.equal(await f.sync(), 0);
  await f.onPi(() => setConversationSharing(id, true));
  assert.equal(await f.sync(), 2);
  assert.deepEqual(f.delivered, [[1], [2], [2, 3]]);
  assert.deepEqual(f.returned.at(-1), [{ sequence: 2, status: 'duplicate' }, { sequence: 3, status: 'saved' }]);
  assert.equal(readReceivedConversations()?.messages.length, 3);
});

test('receipt outside the submitted batch is rejected and no operation is acknowledged on Pi', async t => {
  const f = await fixture(t);
  const a = conversation('Xin chào');
  await f.save([a], [change(1, a)]);
  f.forgeReceipt();
  await assert.rejects(f.sync(), /invalid receipt/);
  await assert.rejects(f.receipt(), { code: 'ENOENT' });
});

test('reuse of an operation sequence with different data never overwrites the committed message', async t => {
  const f = await fixture(t);
  const a = conversation('Nội dung gốc');
  await f.save([a], [change(1, a)]);
  f.dropNextReply();
  await assert.rejects(f.sync());
  a.message.text = 'Nội dung khác';
  await f.save([a], [change(1, a)]);
  assert.equal(await f.sync(), 0);
  assert.deepEqual(f.returned[1], [{ sequence: 1, status: 'conflict' }]);
  assert.equal(readReceivedConversations()?.messages[0].text, 'Nội dung gốc');
  assert.deepEqual((await f.receipt()).acknowledged, []);
});

test('#8 & #9: corrupt ack JSON never crashes Kiosk/worker and out-of-range ack never hides new pending ops', async t => {
  const f = await fixture(t);
  await writeFile(join(f.directory, 'conversation-sync-ack.json'), '{corrupt-json');
  const id = await f.onPi(async () => {
    const { conversation: c } = await createConversationWithFirstMessage('Khách mới');
    await setConversationSharing(c.id, true);
    return c.id;
  });
  assert.equal(await f.sync(), 1);
  assert.equal(readReceivedConversations()?.conversations.length, 1);

  // Write an out-of-range ack sequence (99 > current stream sequence 1) and add a new message (seq 2).
  const currentReceipt = await f.receipt();
  await writeFile(join(f.directory, 'conversation-sync-ack.json'), JSON.stringify({
    ...currentReceipt,
    acknowledged: [1, 99],
    version: undefined,
  }));
  await f.onPi(() => appendMessage(id, 'Tin mới sau ack lệch', ['sign']));
  assert.equal(await f.sync(), 1);
  assert.equal(readReceivedConversations()?.messages.length, 2);
});

test('#6 & #10: inconsistent conversation never blocks valid conversations and lockfile skips concurrent run', async t => {
  const f = await fixture(t);
  const bad = conversation('Phiên lỗi');
  const good = conversation('Phiên hợp lệ');
  // Omit bad.message from conversations.json messages array so bad is inconsistent.
  await writeFile(join(f.directory, 'conversations.json'), JSON.stringify({
    schemaVersion: 1,
    conversations: [bad.thread, good.thread],
    messages: [good.message],
    sync: {
      stream: randomUUID(),
      sequence: 2,
      pending: [change(1, bad), change(2, good)],
    },
  }));

  // Active lockfile causes clean 0 return without HTTP request.
  await writeFile(join(f.directory, 'conversation-sync.lock'), JSON.stringify({
    pid: process.pid,
    startedAt: Date.now(),
  }));
  assert.equal(await f.sync(), 0);
  assert.equal(f.delivered.length, 0);
  await rm(join(f.directory, 'conversation-sync.lock'));

  // Now bad is isolated and good syncs cleanly.
  assert.equal(await f.sync(), 1);
  assert.deepEqual(f.delivered, [[2]]);
  assert.deepEqual(readReceivedConversations()?.conversations.map(c => c.title), ['Phiên hợp lệ']);
});

test('view=changes returns synced create/message/rename/delete history with source & kind filters', async t => {
  const f = await fixture(t);
  const id = await f.onPi(async () => {
    const { conversation: c } = await createConversationWithFirstMessage('Hỏi đường', ['sign']);
    await setConversationSharing(c.id, true);
    await appendMessage(c.id, 'Ở tầng 2', ['keyboard']);
    await renameConversation(c.id, 'Hỏi đường tầng 2');
    return c.id;
  });
  assert.equal(await f.sync(), 3);
  try {
    await credentials('test-admin', 'local-test-password', 'setup');
    const headers = { host: '127.0.0.1:3310', cookie: sessionCookie('test-admin').split(';')[0] };
    const base = 'http://127.0.0.1:3310/api/admin/conversation-sync?view=changes';

    const allRes = await received(new Request(base, { headers }));
    assert.equal(allRes.status, 200);
    const allBody = await allRes.json();
    assert.equal(allBody.total, 3);
    assert.equal(allBody.syncStatus.totalReceipts, 3);
    assert.equal(allBody.syncStatus.activeConversations, 1);

    const signRes = await received(new Request(`${base}&source=sign`, { headers }));
    const signBody = await signRes.json();
    assert.equal(signBody.total, 1);
    assert.equal(signBody.items[0].kind, 'create');

    const renameRes = await received(new Request(`${base}&kind=rename`, { headers }));
    const renameBody = await renameRes.json();
    assert.equal(renameBody.total, 1);
    assert.equal(renameBody.items[0].title, 'Hỏi đường tầng 2');
  } finally {
    database().close();
  }
  assert.ok(id);
});
