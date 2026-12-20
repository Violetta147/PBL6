import { open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

async function readReceipt(path) {
  return JSON.parse(await readFile(path, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '{}';
    throw error;
  }));
}

export async function syncConversations({ directory, endpoint, token }) {
  const target = new URL(endpoint);
  if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || target.username || target.password ||
      target.search || target.hash || target.pathname !== '/api/admin/conversation-sync' || !/^[a-f0-9]{64}$/.test(token)) {
    throw new Error('Conversation sync requires a loopback endpoint and a shared token');
  }

  const receiptPath = join(directory, 'conversation-sync-ack.json');
  const receipt = await readReceipt(receiptPath);
  const file = await open(join(directory, 'conversations.json'), 'r').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!file) return 0;

  let snapshot;
  let version;
  try {
    const stat = await file.stat({ bigint: true });
    version = `${stat.ino}:${stat.mtimeNs}:${stat.size}`;
    if (receipt.version === version) return 0;
    snapshot = JSON.parse(await file.readFile('utf8'));
  } finally {
    await file.close();
  }
  if (!snapshot.sync) return 0;

  const { stream, pending } = snapshot.sync;
  const last = receipt.stream === stream ? receipt.sequence : 0;
  const batch = pending.filter(change => change.sequence > last).slice(0, 12);
  const conversationIds = new Set(batch.map(change => change.id));
  const messageIds = new Set(batch.map(change => change.messageId));
  const conversations = new Map(snapshot.conversations.filter(item => conversationIds.has(item.id)).map(item => [item.id, item]));
  const messages = new Map(snapshot.messages.filter(item => messageIds.has(item.id)).map(item => [item.id, item]));
  const changes = batch.map(({ sequence, kind, id, time, title, messageId }) => {
    const event = { sequence, kind, id, time };
    if (kind === 'delete') return event;
    if (kind === 'rename') return { ...event, title };
    const conversation = conversations.get(id);
    const message = messages.get(messageId);
    if (!conversation || !message) throw new Error('Conversation queue and storage are inconsistent');
    const { text, createdAt, sources } = message;
    return {
      ...event, title: title ?? conversation.title, createdAt: conversation.createdAt,
      message: { id: messageId, text, createdAt, sources },
    };
  });
  const sequence = batch.at(-1)?.sequence ?? last;
  if (changes.length) {
    const response = await fetch(target, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ stream, changes }),
    });
    if (!response.ok) throw new Error(`Conversation sync returned HTTP ${response.status}`);
    const confirmation = await response.json();
    if (confirmation.stream !== stream || !Number.isSafeInteger(confirmation.sequence) || confirmation.sequence < sequence) {
      throw new Error('Conversation sync was not acknowledged');
    }
  }

  const temporary = `${receiptPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify({
      stream, sequence, version: pending.at(-1)?.sequence > sequence ? undefined : version,
    }), { mode: 0o600, flag: 'wx' });
    await rename(temporary, receiptPath);
  } finally {
    await rm(temporary, { force: true });
  }
  return changes.length;
}

if (import.meta.main) {
  try {
    const { PBL6_STT_DATA_DIR, PBL6_CONVERSATION_SYNC_URL, PBL6_CONVERSATION_SYNC_TOKEN } = process.env;
    await syncConversations({ directory: PBL6_STT_DATA_DIR, endpoint: PBL6_CONVERSATION_SYNC_URL, token: PBL6_CONVERSATION_SYNC_TOKEN });
  } catch (error) {
    // Log the failure without message bodies, credentials or request headers.
    console.error('Conversation sync did not complete:', error.cause?.code ?? error.name);
    process.exitCode = 1;
  }
}
