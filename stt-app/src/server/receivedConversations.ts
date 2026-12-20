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
      CREATE TABLE IF NOT EXISTS change_events(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device TEXT NOT NULL,
        stream TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        kind TEXT NOT NULL,
        conversation_source_id TEXT NOT NULL,
        conversation_row_id INTEGER,
        title TEXT NOT NULL,
        sources TEXT NOT NULL,
        changed_at TEXT NOT NULL,
        received_at TEXT NOT NULL,
        UNIQUE(device, stream, sequence)
      );
      CREATE INDEX IF NOT EXISTS idx_change_events_time ON change_events(changed_at DESC, id DESC);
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
    let rowId: number | null = current ? Number(current.row_id) : null;
    let eventTitle = '';
    let eventSources: MessageSource[] = [];
    if (change.kind === 'delete') {
      if (current) {
        db.prepare('DELETE FROM messages WHERE conversation=?').run(Number(current.row_id));
        db.prepare("UPDATE conversations SET deleted=1,title='',updated_at=? WHERE row_id=?")
          .run(change.time, Number(current.row_id));
      } else {
        // Remember a deletion even if the Pi pruned the original create before sending it.
        rowId = Number(db.prepare("INSERT INTO conversations(device,stream,source_id,title,created_at,updated_at,deleted) VALUES(?,?,?,'',?,?,1)")
          .run(...key, change.time, change.time).lastInsertRowid);
      }
    } else if (change.kind === 'rename') {
      eventTitle = change.title;
      db.prepare('UPDATE conversations SET title=?,updated_at=? WHERE row_id=?')
        .run(change.title, change.time, Number(current?.row_id));
    } else {
      const id = change.kind === 'create'
        ? db.prepare('INSERT INTO conversations(device,stream,source_id,title,created_at,updated_at) VALUES(?,?,?,?,?,?)')
          .run(...key, change.title, change.createdAt, change.time).lastInsertRowid
        : Number(current?.row_id);
      rowId = Number(id);
      const message = change.message;
      if (db.prepare('SELECT 1 FROM messages WHERE conversation=? AND source_id=?').get(id, message.id)) {
        db.exec('ROLLBACK');
        return 'conflict';
      }
      db.prepare('INSERT INTO messages(conversation,source_id,text,created_at,sources) VALUES(?,?,?,?,?)')
        .run(id, message.id, message.text, message.createdAt, JSON.stringify(message.sources));
      db.prepare('UPDATE conversations SET updated_at=? WHERE row_id=?').run(change.time, id);
      eventSources = message.sources;
      eventTitle = change.kind === 'create'
        ? change.title
        : String((db.prepare('SELECT title FROM conversations WHERE row_id=?').get(id) as { title?: string } | undefined)?.title ?? '');
    }
    db.prepare('INSERT INTO receipts VALUES(?,?,?,?)').run(device, stream, change.sequence, digest);
    db.prepare(`
      INSERT OR IGNORE INTO change_events(
        device, stream, sequence, kind, conversation_source_id, conversation_row_id, title, sources, changed_at, received_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?)
    `).run(
      device,
      stream,
      change.sequence,
      change.kind,
      change.id,
      rowId,
      eventTitle,
      JSON.stringify(eventSources),
      change.time,
      new Date().toISOString()
    );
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

export type SyncChangeKind = 'create' | 'message' | 'rename' | 'delete';
export type ReceivedChangeItem = {
  id: string;
  sequence: number;
  kind: SyncChangeKind;
  conversationId: string | null;
  title: string;
  deleted: boolean;
  sources: MessageSource[];
  time: string;
  receivedAt: string;
};
export type SyncStatusSummary = {
  lastReceivedAt: string | null;
  totalReceipts: number;
  activeConversations: number;
  deletedConversations: number;
};

export function readSyncStatus(): SyncStatusSummary {
  const path = databasePath();
  if (!existsSync(path)) {
    return { lastReceivedAt: null, totalReceipts: 0, activeConversations: 0, deletedConversations: 0 };
  }
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const receiptRow = db.prepare('SELECT COUNT(*) AS total FROM receipts').get() as { total?: number } | undefined;
    const convRow = db.prepare(`
      SELECT
        SUM(CASE WHEN deleted=0 THEN 1 ELSE 0 END) AS active,
        SUM(CASE WHEN deleted=1 THEN 1 ELSE 0 END) AS deleted
      FROM conversations
    `).get() as { active?: number | null; deleted?: number | null } | undefined;
    let lastReceivedAt: string | null = null;
    const hasChangesTable = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='change_events'").get()
    );
    if (hasChangesTable) {
      const row = db.prepare('SELECT MAX(received_at) AS latest FROM change_events').get() as { latest?: string | null } | undefined;
      lastReceivedAt = row?.latest ?? null;
    }
    if (!lastReceivedAt) {
      const fallback = db.prepare('SELECT MAX(updated_at) AS latest FROM conversations').get() as { latest?: string | null } | undefined;
      lastReceivedAt = fallback?.latest ?? null;
    }
    return {
      lastReceivedAt,
      totalReceipts: Number(receiptRow?.total ?? 0),
      activeConversations: Number(convRow?.active ?? 0),
      deletedConversations: Number(convRow?.deleted ?? 0),
    };
  } finally {
    db.close();
  }
}

export function readReceivedChanges(options?: {
  kind?: string | null;
  source?: string | null;
  from?: string | null;
  to?: string | null;
  page?: string | number | null;
  pageSize?: string | number | null;
}) {
  const rawPageSize = Number(options?.pageSize ?? 12);
  const pageSize = Number.isFinite(rawPageSize) && rawPageSize >= 1 ? Math.min(100, Math.floor(rawPageSize)) : 12;
  const rawPage = Number(options?.page ?? 1);
  const requestedPage = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const path = databasePath();
  if (!existsSync(path)) {
    return { items: [] as ReceivedChangeItem[], total: 0, page: 1, pageSize, totalPages: 1 };
  }

  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const hasChangesTable = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='change_events'").get()
    );
    let rows: ReceivedChangeItem[] = [];
    if (hasChangesTable) {
      rows = db.prepare(`
        SELECT e.id, e.sequence, e.kind, e.conversation_row_id, e.title, e.sources, e.changed_at, e.received_at,
               c.title AS current_title, c.deleted AS conv_deleted
        FROM change_events e
        LEFT JOIN conversations c ON c.row_id = e.conversation_row_id
        ORDER BY e.changed_at DESC, e.id DESC
      `).all().map(row => {
        const deleted = Number(row.conv_deleted ?? 0) === 1 || row.kind === 'delete';
        const openable = !deleted && row.conversation_row_id !== null;
        return {
          id: `chg-${row.id}`,
          sequence: Number(row.sequence),
          kind: String(row.kind) as SyncChangeKind,
          conversationId: openable ? String(row.conversation_row_id) : null,
          title: deleted ? '' : String(row.current_title || row.title || ''),
          deleted,
          sources: JSON.parse(String(row.sources || '[]')) as MessageSource[],
          time: String(row.changed_at),
          receivedAt: String(row.received_at),
        };
      });
    }

    if (!rows.length) {
      // Legacy fallback for conversations synced before change_events table existed.
      const legacy = db.prepare(`
        SELECT c.row_id, c.title, c.updated_at, c.deleted,
               m.rowid AS msg_row, m.created_at AS msg_time, m.sources AS msg_sources
        FROM conversations c
        LEFT JOIN messages m ON m.conversation = c.row_id
        ORDER BY c.row_id ASC, m.created_at ASC, m.rowid ASC
      `).all();
      const seenConv = new Set<number>();
      let seq = 0;
      for (const r of legacy) {
        const convId = Number(r.row_id);
        const deleted = Number(r.deleted ?? 0) === 1;
        if (deleted) {
          rows.push({
            id: `legacy-del-${convId}`,
            sequence: ++seq,
            kind: 'delete',
            conversationId: null,
            title: '',
            deleted: true,
            sources: [],
            time: String(r.updated_at),
            receivedAt: String(r.updated_at),
          });
          continue;
        }
        if (r.msg_row == null) continue;
        const isFirst = !seenConv.has(convId);
        seenConv.add(convId);
        rows.push({
          id: `legacy-${convId}-${r.msg_row}`,
          sequence: ++seq,
          kind: isFirst ? 'create' : 'message',
          conversationId: String(convId),
          title: String(r.title || ''),
          deleted: false,
          sources: JSON.parse(String(r.msg_sources || '[]')) as MessageSource[],
          time: String(r.msg_time),
          receivedAt: String(r.msg_time),
        });
      }
      rows.sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
    }

    const kindFilter = options?.kind && ['create', 'message', 'rename', 'delete'].includes(options.kind)
      ? options.kind
      : '';
    const sourceFilter = options?.source && (MESSAGE_SOURCES as readonly string[]).includes(options.source)
      ? (options.source as MessageSource)
      : '';
    const fromMs = options?.from && /^\d{4}-\d{2}-\d{2}$/.test(options.from)
      ? Date.parse(`${options.from}T00:00:00+07:00`)
      : null;
    const toMs = options?.to && /^\d{4}-\d{2}-\d{2}$/.test(options.to)
      ? Date.parse(`${options.to}T23:59:59.999+07:00`)
      : null;

    const filtered = rows.filter(item => {
      if (kindFilter && item.kind !== kindFilter) return false;
      if (sourceFilter) {
        if (item.kind === 'rename' || item.kind === 'delete') return false;
        if (!item.sources.includes(sourceFilter)) return false;
      }
      const ms = Date.parse(item.time);
      if (fromMs !== null && Number.isFinite(ms) && ms < fromMs) return false;
      if (toMs !== null && Number.isFinite(ms) && ms > toMs) return false;
      return true;
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requestedPage, totalPages);
    const items = filtered.slice((page - 1) * pageSize, page * pageSize);
    return { items, total, page, pageSize, totalPages };
  } finally {
    db.close();
  }
}
