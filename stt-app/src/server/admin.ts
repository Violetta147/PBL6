import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { storageDirectory } from './storage';
import { AppError } from './errors';
import { requireLocalOrigin } from './http';

export type User = { name: string; role: 'admin' | 'viewer'; hasEmail?: boolean };
const derive = promisify(scrypt);
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
let connection: DatabaseSync | undefined;

export function database() {
  if (connection) return connection;
  const path = storageDirectory();
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(path, 'admin.sqlite'));
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS users(name TEXT PRIMARY KEY, role TEXT, salt TEXT, secret BLOB);
    CREATE TABLE IF NOT EXISTS recovery(name TEXT PRIMARY KEY, email TEXT NOT NULL, digest TEXT UNIQUE, sent INTEGER);
    CREATE TABLE IF NOT EXISTS invites(name TEXT PRIMARY KEY,email TEXT,digest TEXT UNIQUE,expires INTEGER);
    CREATE TABLE IF NOT EXISTS email_checks(name TEXT PRIMARY KEY,email TEXT,digest TEXT,expires INTEGER,tries INTEGER);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, name TEXT, expires INTEGER);
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, time INTEGER, actor TEXT, event TEXT, target TEXT);
    CREATE TABLE IF NOT EXISTS readings(id INTEGER PRIMARY KEY, time INTEGER, device TEXT, state TEXT, camera REAL, pose REAL, queue INTEGER);
    CREATE INDEX IF NOT EXISTS device_time ON readings(device,time);
    CREATE TABLE IF NOT EXISTS alerts(id INTEGER PRIMARY KEY, device TEXT, state TEXT, time INTEGER, resolved INTEGER, acknowledged TEXT);
  `);
  connection = db;
  return db;
}

export function audit(actor: string, event: string, target = '') {
  database().prepare('INSERT INTO audit(time,actor,event,target) VALUES(?,?,?,?)').run(Date.now(), actor, event, target);
}

export function token(request: Request) {
  return hash(request.headers.get('cookie')?.match(/(?:^|;\s*)pbl6_admin=([a-f0-9]{64})(?:;|$)/)?.[1] ?? '');
}

export function current(request: Request) {
  if (!request.headers.get('cookie')?.includes('pbl6_admin=')) return undefined;
  return database().prepare('SELECT u.name,u.role FROM users u JOIN sessions s ON s.name=u.name WHERE s.token=? AND s.expires>?')
    .get(token(request), Date.now()) as User | undefined;
}

export function requireUser(request: Request, adminOnly = false) {
  requireLocalOrigin(request, request.method !== 'GET');
  const user = current(request);
  if (!user) throw new AppError('login', 'Vui lòng đăng nhập lại.', 401);
  if (adminOnly && user.role !== 'admin') throw new AppError('role', 'Cần quyền quản trị viên.', 403);
  return user;
}

export function configured() {
  if (!existsSync(join(storageDirectory(), 'admin.sqlite'))) return false;
  return Boolean(database().prepare('SELECT 1 FROM users LIMIT 1').get());
}

export async function credentials(name: string, password: string, mode: 'setup' | 'add' | 'login', role: User['role'], viewerOnly = false) {
  const db = database();
  if (!/^[a-z0-9._-]{3,40}$/.test(name) || typeof password !== 'string' || password.length < 10 || password.length > 128)
    throw new AppError('invalid', 'Tên dùng 3–40 chữ cái Latin, số hoặc . _ -. Mật khẩu dài 10–128 ký tự.');
  if (mode === 'login') {
    const attempts = db.prepare("SELECT COUNT(*) AS n FROM audit WHERE actor=? AND event='Sai đăng nhập' AND time>?").get(name, Date.now()-60000);
    if (Number(attempts?.n) >= 5) throw new AppError('limit', 'Hãy đợi một phút rồi thử lại.', 429);
    const row = db.prepare('SELECT salt,secret,role FROM users WHERE name=?').get(name);
    const key = await derive(password, String(row?.salt ?? 'invalid'), 64) as Buffer;
    if (!row || !timingSafeEqual(key, row.secret as Uint8Array) || (viewerOnly && row.role !== 'viewer') ||
        !db.prepare('SELECT 1 FROM users WHERE name=? AND salt=? AND role=?').get(name,row.salt,row.role)) {
      audit(name, 'Sai đăng nhập');
      throw new AppError('invalid', 'Tên hoặc mật khẩu chưa đúng.', 401);
    }
    return;
  }
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64) as Buffer;
  const insert = mode === 'setup'
    ? 'INSERT INTO users SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM users)'
    : 'INSERT OR IGNORE INTO users VALUES(?,?,?,?)';
  if (!db.prepare(insert).run(name, role, salt, key).changes)
    throw new AppError('exists', 'Tài khoản đã tồn tại. Hãy đăng nhập hoặc chọn tên khác.', 409);
}

export function sessionCookie(name?: string) {
  const raw = randomBytes(32).toString('hex');
  const seconds = name ? 28800 : 0;
  if (name) {
    const db = database();
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(raw), name, Date.now()+seconds*1000);
  }
  return 'pbl6_admin=' + (name ? raw : '') + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + seconds;
}

export function record(data: Record<string, unknown>) {
  const {device, state, camera, pose, queue} = data;
  if (typeof device !== 'string' || !/^https?:\/\/[\w.:[\]-]+$/.test(device) || device.length > 200 ||
      typeof state !== 'string' || !['offline','vision_offline','error','running','idle'].includes(state))
    throw new AppError('invalid', 'Địa chỉ hoặc trạng thái không hợp lệ.');
  const metric = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  const db = database();
  const now = Date.now();
  db.exec('BEGIN IMMEDIATE');
  try {
    const last = db.prepare('SELECT time,state FROM readings WHERE device=? ORDER BY id DESC LIMIT 1').get(device);
    const changed = last?.state !== state;
    if (changed || now - Number(last?.time) >= 30000) {
      db.prepare('INSERT INTO readings(time,device,state,camera,pose,queue) VALUES(?,?,?,?,?,?)')
        .run(now,device,state,metric(camera),metric(pose),metric(queue));
      db.prepare('DELETE FROM readings WHERE device=? AND time<?').run(device,now-30*86400000);
    }
    if (changed) {
      db.prepare('UPDATE alerts SET resolved=? WHERE device=? AND resolved IS NULL').run(now,device);
      if (state === 'offline' || state === 'vision_offline' || state === 'error')
        db.prepare('INSERT INTO alerts(device,state,time) VALUES(?,?,?)').run(device,state,now);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
