import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MESSAGE_SOURCES, type Conversation, type Message, type MessageSource } from '../contracts';
import { AppError } from './errors';
import { storageDirectory } from './storage';

const maxBatchSize = 12;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const deviceName = /^[a-zA-Z0-9_-]{1,64}$/;
type BaseChange = { sequence: number; id: string; time: string };
type IncomingMessage = Omit<Message, 'conversationId'>;
type Change = BaseChange & (
  | { kind: 'create'; title: string; createdAt: string; message: IncomingMessage }
  | { kind: 'message'; message: IncomingMessage }
  | { kind: 'rename'; title: string }
  | { kind: 'delete' }
);
type Batch = { device: string; stream: string; batchId: string; changes: Change[] };
type Status = 'saved' | 'duplicate' | 'conflict' | 'missing_conversation' | 'blocked';

function invalid(): never {
  throw new AppError('invalid_batch', 'Lô hội thoại không hợp lệ.');
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

function string(value: unknown, pattern: RegExp): string {
  if (typeof value !== 'string' || !pattern.test(value)) invalid();
  return value;
}

function date(value: unknown): string {
  if (typeof value !== 'string' || value.length > 32 || !Number.isFinite(Date.parse(value))) invalid();
  return new Date(value).toISOString();
}

function content(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) invalid();
  return value;
}

// Construct the same field order for every delivery so JSON formatting is immaterial.
export function parseBatch(value: unknown): Batch {
  const batch = object(value);
  const device = string(batch.device, deviceName);
  const stream = string(batch.stream, uuid);
  const batchId = string(batch.batchId, uuid);
  if (!Array.isArray(batch.changes) || !batch.changes.length || batch.changes.length > maxBatchSize) invalid();
  let previous = 0;
  const changes = batch.changes.map((item): Change => {
    const change = object(item);
    const sequence = change.sequence;
    if (typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence <= previous) invalid();
    previous = sequence;
    const base = { sequence, id: string(change.id, uuid), time: date(change.time) };
    if (change.kind === 'delete') return { ...base, kind: 'delete' };
    if (change.kind === 'rename') return { ...base, kind: 'rename', title: content(change.title, 80) };
    if (change.kind !== 'create' && change.kind !== 'message') invalid();
    const message = object(change.message);
    const sources = message.sources;
    if (!Array.isArray(sources) || !sources.length || sources.length > MESSAGE_SOURCES.length ||
        !sources.every(source => MESSAGE_SOURCES.includes(source))) invalid();
    const normalized = {
      id: string(message.id, uuid), text: content(message.text, 2000),
      createdAt: date(message.createdAt), sources: [...new Set<MessageSource>(sources)].sort(),
    };
    if (change.kind === 'create') {
      return { ...base, kind: 'create', title: content(change.title, 80),
        createdAt: date(change.createdAt), message: normalized };
    }
    return { ...base, kind: 'message', message: normalized };
  });
  return { device, stream, batchId, changes };
}

function databasePath() {
  return join(storageDirectory(), 'received-conversations.sqlite');
}

function openForWrite() {
  mkdirSync(storageDirectory(), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(databasePath(), { enableForeignKeyConstraints: true });
  try {
    db.exec(`
      PRAGMA busy_timeout=5000;
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS receipts(
        device TEXT, stream TEXT, sequence INTEGER, digest TEXT NOT NULL,
        PRIMARY KEY(device, stream, sequence)
      );
      CREATE TABLE IF NOT EXISTS conversations(
        row_id INTEGER PRIMARY KEY AUTOINCREMENT,
        device TEXT, stream TEXT, source_id TEXT,
        title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0,
        UNIQUE(device, stream, source_id)
      );
      CREATE TABLE IF NOT EXISTS messages(
        conversation INTEGER REFERENCES conversations(row_id),
        source_id TEXT, text TEXT NOT NULL, created_at TEXT NOT NULL, sources TEXT NOT NULL,
        PRIMARY KEY(conversation, source_id)
      );
    `);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function applyChange(db: DatabaseSync, batch: Batch, change: Change): Status {
  const { device, stream } = batch;
  const key = [device, stream, change.id] as const;
  const digest = createHash('sha256').update(JSON.stringify(change)).digest('hex');
  db.exec('BEGIN IMMEDIATE');
  try {
    const previous = db.prepare('SELECT digest FROM receipts WHERE device=? AND stream=? AND sequence=?')
      .get(device, stream, change.sequence);
    if (previous) {
      db.exec('COMMIT');
      return previous.digest === digest ? 'duplicate' : 'conflict';
    }
    const current = db.prepare('SELECT row_id, deleted FROM conversations WHERE device=? AND stream=? AND source_id=?')
      .get(...key);
    if ((change.kind === 'create' && current) || (current?.deleted && change.kind !== 'delete')) {
      db.exec('ROLLBACK');
      return 'conflict';
    }
    if (!current && (change.kind === 'message' || change.kind === 'rename')) {
      db.exec('ROLLBACK');
      return 'missing_conversation';
    }
    if (change.kind === 'delete') {
      if (current) {
        db.prepare('DELETE FROM messages WHERE conversation=?').run(Number(current.row_id));
        db.prepare("UPDATE conversations SET deleted=1,title='',updated_at=? WHERE row_id=?")
          .run(change.time, Number(current.row_id));
      } else {
        // Remember a deletion even if the Pi pruned the original create before sending it.
        db.prepare("INSERT INTO conversations(device,stream,source_id,title,created_at,updated_at,deleted) VALUES(?,?,?,'',?,?,1)")
          .run(...key, change.time, change.time);
      }
    } else if (change.kind === 'rename') {
      db.prepare('UPDATE conversations SET title=?,updated_at=? WHERE row_id=?')
        .run(change.title, change.time, Number(current?.row_id));
    } else {
      const id = change.kind === 'create'
        ? db.prepare('INSERT INTO conversations(device,stream,source_id,title,created_at,updated_at) VALUES(?,?,?,?,?,?)')
          .run(...key, change.title, change.createdAt, change.time).lastInsertRowid
        : Number(current?.row_id);
      const message = change.message;
      if (db.prepare('SELECT 1 FROM messages WHERE conversation=? AND source_id=?').get(id, message.id)) {
        db.exec('ROLLBACK');
        return 'conflict';
      }
      db.prepare('INSERT INTO messages(conversation,source_id,text,created_at,sources) VALUES(?,?,?,?,?)')
        .run(id, message.id, message.text, message.createdAt, JSON.stringify(message.sources));
      db.prepare('UPDATE conversations SET updated_at=? WHERE row_id=?').run(change.time, id);
    }
    db.prepare('INSERT INTO receipts VALUES(?,?,?,?)').run(device, stream, change.sequence, digest);
    db.exec('COMMIT');
    return 'saved';
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export function receiveBatch(batch: Batch) {
  const db = openForWrite();
  const blocked = new Set<string>();
  try {
    return batch.changes.map(change => {
      const status = blocked.has(change.id) ? 'blocked' : applyChange(db, batch, change);
      if (status !== 'saved' && status !== 'duplicate') blocked.add(change.id);
      return { sequence: change.sequence, status };
    });
  } finally {
    db.close();
  }
}

export function readReceivedConversations() {
  const path = databasePath();
  if (!existsSync(path)) return null;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (!db.prepare('SELECT 1 FROM receipts LIMIT 1').get()) return null;
    const conversations: Conversation[] = db.prepare(`
      SELECT c.row_id, c.title, c.created_at, c.updated_at, COUNT(m.source_id) AS count
      FROM conversations c LEFT JOIN messages m ON m.conversation=c.row_id
      WHERE c.deleted=0 GROUP BY c.row_id ORDER BY c.updated_at DESC, c.row_id DESC
    `).all().map(row => ({
      id: String(row.row_id), title: String(row.title), createdAt: String(row.created_at),
      updatedAt: String(row.updated_at), messageCount: Number(row.count),
    }));
    const messages: Message[] = db.prepare(`
      SELECT m.* FROM messages m JOIN conversations c ON c.row_id=m.conversation
      WHERE c.deleted=0 ORDER BY m.created_at, m.rowid
    `).all().map(row => ({
      id: String(row.source_id), conversationId: String(row.conversation), text: String(row.text),
      createdAt: String(row.created_at), sources: JSON.parse(String(row.sources)),
    }));
    return { conversations, messages };
  } finally {
    db.close();
  }
}
