import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { GET as received, POST } from '../app/api/admin/conversation-sync/route';
import { GET as overview } from '../app/api/admin/overview/route';
import { syncConversations } from '../scripts/conversation-sync.mjs';
import { credentials, database, sessionCookie } from '../src/server/admin';
import { readReceivedConversations } from '../src/server/receivedConversations';
import { appendMessage } from '../src/server/storage';

const time = '2026-12-20T10:00:00.000Z';
const token = 'ab'.repeat(32);

function conversation(text: string) {
  const thread = { id: randomUUID(), title: text, createdAt: time, updatedAt: time, messageCount: 1 };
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
    await credentials('test-admin', 'local-test-password', 'setup', 'admin');
    const headers = { host: '127.0.0.1:3310', cookie: sessionCookie('test-admin').split(';')[0] };
    const response = await overview(new Request('http://127.0.0.1:3310/api/admin/overview', { headers }));
    assert.equal(response.status, 200);
    const counts = await response.json();
    assert.equal(counts.messages, 1);
    assert.equal(counts.conversations, 1);
    const path = 'http://127.0.0.1:3310/api/admin/conversation-sync';
    const list = await received(new Request(path, { headers }));
    const [record] = await list.json();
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
  const homelab = process.env.PBL6_STT_DATA_DIR;
  process.env.PBL6_STT_DATA_DIR = f.directory;
  process.env.PBL6_ADMIN_ONLY = '0';
  try {
    await appendMessage(a.thread.id, 'Một câu mới', ['keyboard']);
    const pi = JSON.parse(await readFile(join(f.directory, 'conversations.json'), 'utf8'));
    assert.deepEqual(pi.sync.pending.map((item: { sequence: number }) => item.sequence), [2, 4]);
  } finally {
    process.env.PBL6_STT_DATA_DIR = homelab;
    process.env.PBL6_ADMIN_ONLY = '1';
  }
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
