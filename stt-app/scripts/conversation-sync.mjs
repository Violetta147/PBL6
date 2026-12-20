import { open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { acknowledgedSequences, conflictSequences, readAckReceipt, syncLog } from '../src/server/conversation-sync-log.mjs';

const LOCK_STALE_MS = 120_000;

function isPidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

async function acquireLock(lockPath) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const handle = await open(lockPath, 'wx', 0o600);
      await handle.writeFile(JSON.stringify({ pid: process.pid, startedAt: Date.now() }), 'utf8');
      return handle;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      try {
        const existing = JSON.parse(await readFile(lockPath, 'utf8'));
        const age = Date.now() - Number(existing?.startedAt ?? 0);
        if (age <= LOCK_STALE_MS && isPidAlive(existing?.pid)) {
          syncLog('pi', 'info', 'sync_locked', { pid: existing.pid });
          return null;
        }
      } catch {
        // Corrupt or unreadable lockfile is treated as stale.
      }
      await rm(lockPath, { force: true });
    }
  }
  syncLog('pi', 'info', 'sync_locked', {});
  return null;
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

  const lockPath = join(directory, 'conversation-sync.lock');
  const lockHandle = await acquireLock(lockPath);
  if (!lockHandle) return 0;

  try {
    const receiptPath = join(directory, 'conversation-sync-ack.json');
    const snapshotPath = join(directory, 'conversations.json');
    const receipt = await readAckReceipt(receiptPath);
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
    const maxSequence = Number.isSafeInteger(snapshot.sync.sequence)
      ? snapshot.sync.sequence
      : pending.reduce((max, item) => Math.max(max, Number(item.sequence) || 0), 0);
    const matchedReceipt = receipt.device === device ? receipt : null;
    if (matchedReceipt?.stream === stream && Array.isArray(matchedReceipt.acknowledged) &&
        matchedReceipt.acknowledged.some(seq => Number.isSafeInteger(seq) && seq > maxSequence)) {
      syncLog('pi', 'warn', 'ack_out_of_range', { maxSequence });
    }
    const acknowledged = acknowledgedSequences(matchedReceipt, stream, maxSequence);
    const knownConflicts = conflictSequences(matchedReceipt, stream, maxSequence);
    const unconfirmed = authorizedChanges(snapshot).filter(change =>
      !acknowledged.has(change.sequence) && !knownConflicts.has(change.sequence));

    const conversations = new Map(snapshot.conversations.map(item => [item.id, item]));
    const messages = new Map(snapshot.messages.map(item => [item.id, item]));
    const brokenConversations = new Set();
    let changes = [];
    for (const item of unconfirmed) {
      if (changes.length >= 12) break;
      const { sequence, kind, id, time, title, messageId } = item;
      if (brokenConversations.has(id)) continue;
      const event = { sequence, kind, id, time };
      if (kind === 'delete') {
        changes.push(event);
        continue;
      }
      if (kind === 'rename') {
        changes.push({ ...event, title });
        continue;
      }
      const conversation = conversations.get(id);
      const message = messages.get(messageId);
      if (!conversation || message?.conversationId !== id) {
        brokenConversations.add(id);
        syncLog('pi', 'error', 'change_inconsistent', { sequence, kind });
        continue;
      }
      const { text, createdAt, sources } = message;
      const payload = { ...event, message: { id: messageId, text, createdAt, sources } };
      changes.push(kind === 'create'
        ? { ...payload, title, createdAt: conversation.createdAt }
        : payload);
    }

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
      const batchId = randomUUID();
      const started = Date.now();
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
        if (confirmation?.device !== device || confirmation.stream !== stream ||
            confirmation.batchId !== batchId ||
            !Array.isArray(confirmation.results) || confirmation.results.length !== remaining.size ||
            !confirmation.results.every(item => item && remaining.delete(item.sequence) && statuses.includes(item.status))) {
          throw new Error('Conversation sync returned an invalid receipt');
        }
        for (const { sequence, status } of confirmation.results) {
          if (status === 'saved' || status === 'duplicate') acknowledged.add(sequence);
          if (status === 'saved') saved++;
          if (status === 'duplicate') duplicates++;
          if (status === 'conflict') {
            conflicts++;
            knownConflicts.add(sequence);
          }
        }
        const remainingCount = unconfirmed.length - saved - duplicates - conflicts;
        syncLog('pi', conflicts ? 'error' : remainingCount || duplicates ? 'warn' : 'info', 'batch_acknowledged', {
          batchId, saved, duplicates, pending: Math.max(0, remainingCount), conflicts, durationMs: Date.now() - started,
        });
      } catch (error) {
        const permanent = httpStatus >= 400 && httpStatus < 500;
        syncLog('pi', permanent || (httpStatus >= 200 && httpStatus < 300) ? 'error' : 'warn', 'batch_unconfirmed', {
          batchId, httpStatus, permanent, pending: unconfirmed.length, durationMs: Date.now() - started,
        });
        throw error;
      }
    }

    const latestReceipt = await readAckReceipt(receiptPath);
    const latestMatched = latestReceipt.device === device ? latestReceipt : null;
    for (const seq of acknowledgedSequences(latestMatched, stream, maxSequence)) acknowledged.add(seq);
    for (const seq of conflictSequences(latestMatched, stream, maxSequence)) knownConflicts.add(seq);

    const remainingAfter = unconfirmed.length - saved - duplicates - conflicts;
    const temporary = `${receiptPath}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify({
        device,
        stream,
        acknowledged: pending.filter(change => acknowledged.has(change.sequence)).map(change => change.sequence),
        ...(knownConflicts.size ? {
          conflicts: pending.filter(change => knownConflicts.has(change.sequence)).map(change => change.sequence),
        } : {}),
        version: remainingAfter <= 0 && brokenConversations.size === 0 ? version : undefined,
      }), { mode: 0o600, flag: 'wx' });
      await rename(temporary, receiptPath);
    } finally {
      await rm(temporary, { force: true });
    }
    return saved + duplicates;
  } finally {
    await lockHandle.close().catch(() => {});
    await rm(lockPath, { force: true }).catch(() => {});
  }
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
