import { open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { acknowledgedSequences, syncLog } from '../src/server/conversation-sync-log.mjs';

async function readReceipt(path) {
  return JSON.parse(await readFile(path, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '{}';
    throw error;
  }));
}

function authorizedChanges(snapshot) {
  const shared = new Set(snapshot.conversations.filter(item => item.sharingEnabled === true).map(item => item.id));
  return snapshot.sync.pending.filter(change =>
    change.kind === 'delete' ? change.authorizedDelete === true : shared.has(change.id));
}

export async function syncConversations({ directory, endpoint, token, device = 'pi' }) {
  const target = new URL(endpoint);
  if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || target.username || target.password ||
      target.search || target.hash || target.pathname !== '/api/admin/conversation-sync' || !/^[a-f0-9]{64}$/.test(token) ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(device)) {
    throw new Error('Conversation sync requires a loopback endpoint and a shared token');
  }

  const receiptPath = join(directory, 'conversation-sync-ack.json');
  const snapshotPath = join(directory, 'conversations.json');
  const receipt = await readReceipt(receiptPath);
  const file = await open(snapshotPath, 'r').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!file) return 0;

  let snapshot;
  let version;
  try {
    const stat = await file.stat({ bigint: true });
    version = `${stat.ino}:${stat.mtimeNs}:${stat.size}`;
    if (receipt.device === device && Array.isArray(receipt.acknowledged) && receipt.version === version) return 0;
    snapshot = JSON.parse(await file.readFile('utf8'));
  } finally {
    await file.close();
  }
  if (!snapshot.sync) return 0;

  const { stream, pending } = snapshot.sync;
  const acknowledged = acknowledgedSequences(receipt.device === device ? receipt : null, stream);
  const unconfirmed = authorizedChanges(snapshot).filter(change => !acknowledged.has(change.sequence));
  const batch = unconfirmed.slice(0, 12);
  const batchId = randomUUID();
  const started = Date.now();
  const conversationIds = new Set(batch.map(change => change.id));
  const messageIds = new Set(batch.map(change => change.messageId));
  const conversations = new Map(snapshot.conversations.filter(item => conversationIds.has(item.id)).map(item => [item.id, item]));
  const messages = new Map(snapshot.messages.filter(item => messageIds.has(item.id)).map(item => [item.id, item]));
  let changes = batch.map(({ sequence, kind, id, time, title, messageId }) => {
    const event = { sequence, kind, id, time };
    if (kind === 'delete') return event;
    if (kind === 'rename') return { ...event, title };
    const conversation = conversations.get(id);
    const message = messages.get(messageId);
    if (!conversation || message?.conversationId !== id) throw new Error('Conversation queue and storage are inconsistent');
    const { text, createdAt, sources } = message;
    const payload = { ...event, message: { id: messageId, text, createdAt, sources } };
    return kind === 'create'
      ? { ...payload, title, createdAt: conversation.createdAt }
      : payload;
  });
  let saved = 0;
  let duplicates = 0;
  let conflicts = 0;
  if (changes.length) {
    // Kiosk writes replace the file atomically. Read the current path again before sending.
    const latest = JSON.parse(readFileSync(snapshotPath, 'utf8'));
    if (latest.sync?.stream !== stream) return 0;
    const allowed = new Set(authorizedChanges(latest).map(change => change.sequence));
    changes = changes.filter(change => allowed.has(change.sequence));
  }
  if (changes.length) {
    let httpStatus;
    try {
      const response = await fetch(target, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ device, stream, batchId, changes }),
      });
      httpStatus = response.status;
      if (!response.ok) throw new Error(`Conversation sync returned HTTP ${response.status}`);
      const confirmation = await response.json();
      const remaining = new Set(changes.map(change => change.sequence));
      const statuses = ['saved', 'duplicate', 'conflict', 'missing_conversation', 'blocked'];
      if (confirmation?.device !== device || confirmation.stream !== stream || confirmation.batchId !== batchId ||
          !Array.isArray(confirmation.results) || confirmation.results.length !== remaining.size ||
          !confirmation.results.every(item => item && remaining.delete(item.sequence) && statuses.includes(item.status))) {
        throw new Error('Conversation sync returned an invalid receipt');
      }
      for (const { sequence, status } of confirmation.results) {
        if (status === 'saved' || status === 'duplicate') acknowledged.add(sequence);
        if (status === 'saved') saved++;
        if (status === 'duplicate') duplicates++;
        if (status === 'conflict') conflicts++;
      }
    } catch (error) {
      const permanent = httpStatus >= 400 && httpStatus < 500;
      syncLog('pi', permanent || (httpStatus >= 200 && httpStatus < 300) ? 'error' : 'warn', 'batch_unconfirmed', {
        batchId, httpStatus, pending: unconfirmed.length, durationMs: Date.now() - started,
      });
      throw error;
    }
  }

  const temporary = `${receiptPath}.${randomUUID()}.tmp`;
  const remaining = unconfirmed.length - saved - duplicates;
  try {
    await writeFile(temporary, JSON.stringify({
      device, stream, acknowledged: pending.filter(change => acknowledged.has(change.sequence)).map(change => change.sequence),
      version: remaining ? undefined : version,
    }), { mode: 0o600, flag: 'wx' });
    await rename(temporary, receiptPath);
  } finally {
    await rm(temporary, { force: true });
  }
  if (changes.length) {
    syncLog('pi', conflicts ? 'error' : remaining || duplicates ? 'warn' : 'info', 'batch_acknowledged', {
      batchId, saved, duplicates, pending: remaining, conflicts, durationMs: Date.now() - started,
    });
  }
  return saved + duplicates;
}

async function main() {
  try {
    const { PBL6_STT_DATA_DIR, PBL6_CONVERSATION_SYNC_URL, PBL6_CONVERSATION_SYNC_TOKEN, PBL6_CONVERSATION_SYNC_DEVICE } = process.env;
    await syncConversations({ directory: PBL6_STT_DATA_DIR, endpoint: PBL6_CONVERSATION_SYNC_URL,
      token: PBL6_CONVERSATION_SYNC_TOKEN, device: PBL6_CONVERSATION_SYNC_DEVICE });
  } catch (error) {
    // Log the failure without message bodies, credentials or request headers.
    syncLog('pi', 'error', 'sync_failed', { code: error.cause?.code ?? error.name });
    process.exitCode = 1;
  }
}

if (import.meta.main) void main();
