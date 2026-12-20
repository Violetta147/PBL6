import { audit, configured, credentials, current, database, requireUser, sessionCookie, token } from '../../../src/server/admin';
import { AppError, errorResponse, jsonResponse } from '../../../src/server/errors';
import { boundedBody, requireLocalOrigin } from '../../../src/server/http';
import { createHash } from 'node:crypto';
import { clearConversationsWith } from '../../../src/server/storage';
import { resendChange, activate, finishChange, invite, mailReady, requestReset, resetPassword, startChange } from '../../../src/server/passwordReset';

export const runtime = 'nodejs';

function canResetDatabase(request: Request) {
  return process.env.PBL6_ADMIN_ONLY === '1' && /^127\.0\.0\.1:\d+$/.test(request.headers.get('host') ?? '');
}

function requireSetupCode(value: unknown) {
  if (process.env.PBL6_ADMIN_ONLY !== '1') return;
  const code = typeof value === 'string' ? value.trim() : '';
  if (!code || createHash('sha256').update(code).digest('hex') !== process.env.PBL6_SETUP_HASH)
    throw new AppError('setup_code', 'Cần mã khởi tạo của chủ homelab.', 403);
}

export function GET(request: Request) {
  try {
    requireLocalOrigin(request);
    const team = request.headers.get('x-pbl6-team') === '1';
    const account = current(request);
    const user = account && { ...account, role: team ? 'viewer' : account.role,
      hasEmail: Boolean(database().prepare('SELECT 1 FROM recovery WHERE name=?').get(account.name)) };
    const url = new URL(request.url);
    if (!url.searchParams.has('details')) return jsonResponse({ setup: !team && !configured(), user, needsCode: !team && process.env.PBL6_ADMIN_ONLY === '1' });
    requireUser(request);
    const db = database();
    const device = url.searchParams.get('device') ?? '';
    const days = [1,7,30].find(n => String(n) === url.searchParams.get('days')) ?? 7;
    // Match the UTC+7 calendar dates used by the daily report.
    const day = 86400000;
    const offset = 7 * 3600000;
    const start = (Math.floor((Date.now()+offset)/day)-days+1)*day-offset;
    const view = url.searchParams.get('details');
    const events = view === 'events' || view === '1';
    const accounts = user?.role === 'admin' && (view === 'accounts' || view === '1');
    return jsonResponse({
      users: accounts ? db.prepare('SELECT name,role,email FROM users LEFT JOIN recovery USING(name) ORDER BY name').all() : [],
      mailReady: mailReady(),
      canResetDatabase: accounts && canResetDatabase(request),
      invites: accounts ? db.prepare('SELECT name,email,expires FROM invites ORDER BY expires DESC').all() : [],
      audit: user?.role === 'admin' && (view === 'audit' || view === '1') ? db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 100').all() : [],
      alerts: events ? db.prepare('SELECT * FROM alerts WHERE device=? AND (resolved IS NULL OR resolved>=?) ORDER BY id DESC LIMIT 100').all(device,start) : [],
      readings: events ? db.prepare('SELECT * FROM readings WHERE device=? AND time>=? ORDER BY id DESC LIMIT 100').all(device,start) : [],
      daily: events ? db.prepare(`SELECT date(time/1000,'unixepoch','+7 hours') AS day, count(*) AS total,
        sum(state='offline') AS offline, round(avg(CASE WHEN state='running' THEN camera END),1) AS fps
        FROM readings WHERE device=? AND time>=? GROUP BY day ORDER BY day DESC`).all(device,start) : [],
    });
  } catch (e) { return errorResponse(e); }
}

export async function POST(request: Request) {
  try {
    requireLocalOrigin(request,true);
    const body = JSON.parse(new TextDecoder().decode(await boundedBody(request,4096)));
    const action = body.action;
    const team = request.headers.get('x-pbl6-team') === '1';
    if (team && !['login','logout','forgot','reset','activate','startChange','resendChange','finishChange'].includes(action))
      throw new AppError('role', 'Cổng nhóm chỉ cho phép xem.', 403);
    const name = typeof body.name === 'string' ? body.name.trim().toLowerCase() : '';
    const db = database();
    if (['invite','startChange','resendChange'].includes(action) && !mailReady()) throw new AppError('mail','Chưa bật gửi thư.',503);
    if (action === 'activate') return jsonResponse({name:await activate(body.code,body.password)});
    if (action === 'resendChange' || action === 'startChange' || action === 'finishChange') {
      const self=requireUser(request);
      if (team && self.role!=='viewer') throw new AppError('role','Cần dùng đường quản trị riêng.',403);
      if (action==='startChange') await startChange(self.name,body.email,body.password);
      else if(action==='resendChange') await resendChange(self.name,body.email);
      else finishChange(self.name,body.code);
      return jsonResponse({ok:true});
    }
    if (action === 'forgot') {
      if (!mailReady()) throw new AppError('mail','Homelab chưa cấu hình gửi Gmail.',503);
      if (/^[a-z0-9._-]{3,40}$/.test(name)) void requestReset(name,team).catch(() => {});
      return jsonResponse({ok:true});
    }
    if (action === 'reset') {
      await resetPassword(body.code,body.password,team);
      return jsonResponse({ok:true});
    }
    if (action === 'setup' || action === 'login') {
      if (action === 'setup') requireSetupCode(body.code);
      await credentials(name, body.password, action, 'admin', team);
      const response = jsonResponse({ ok: true });
      response.headers.set('Set-Cookie', sessionCookie(name));
      audit(name, action === 'setup' ? 'Tạo quản trị viên đầu tiên' : 'Đăng nhập');
      return response;
    }
    const user = requireUser(request, action !== 'logout');
    if (action === 'resetDatabase') {
      if (!canResetDatabase(request)) throw new AppError('local_only', 'Mở Web Admin qua đường quản trị riêng.', 403);
      if (body.confirmation !== 'RESET') throw new AppError('confirmation', 'Nhập RESET để xác nhận.');
      requireSetupCode(body.code);
      await credentials(user.name, body.password, 'login', 'admin');
      await clearConversationsWith(() => {
        requireUser(request, true);
        db.exec('BEGIN IMMEDIATE');
        try {
          db.exec(`
            DELETE FROM sessions;
            DELETE FROM email_checks;
            DELETE FROM recovery;
            DELETE FROM invites;
            DELETE FROM users;
            DELETE FROM readings;
            DELETE FROM alerts;
            DELETE FROM audit;
          `);
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      });
      const response = jsonResponse({ ok: true });
      response.headers.set('Set-Cookie', sessionCookie());
      return response;
    }
    if (action === 'logout') {
      db.prepare('DELETE FROM sessions WHERE token=?').run(token(request));
      audit(user.name,'Đăng xuất');
      const response = jsonResponse({ ok: true });
      response.headers.set('Set-Cookie', sessionCookie());
      return response;
    }
    if (action === 'invite') {
      await invite(user.name,name,body.email);
    } else if (action === 'cancelInvite') {
      db.prepare('DELETE FROM invites WHERE name=?').run(name);
      audit(user.name,'Thu hồi lời mời',name);
    } else if (action === 'ack') {
      if (!Number.isSafeInteger(body.id) || !db.prepare('UPDATE alerts SET acknowledged=? WHERE id=? AND acknowledged IS NULL').run(user.name,body.id).changes)
        throw new AppError('alert','Cảnh báo đã thay đổi. Hãy làm mới.');
      audit(user.name,'Xác nhận cảnh báo',String(body.id));
    } else if (action === 'add' || action === 'role') {
      if (!['admin','viewer'].includes(body.role)) throw new AppError('role','Quyền không hợp lệ.');
      if (action === 'add' && process.env.PBL6_ADMIN_ONLY === '1') throw new AppError('invite','Hãy gửi lời mời.',403);
      if (action === 'add') await credentials(name,body.password,'add',body.role);
      else {
        if (name === user.name || !db.prepare('UPDATE users SET role=? WHERE name=?').run(body.role,name).changes)
          throw new AppError('role','Chỉ được đổi quyền tài khoản khác đang tồn tại.');
        db.prepare('DELETE FROM sessions WHERE name=?').run(name);
        db.prepare('UPDATE recovery SET digest=NULL WHERE name=?').run(name);
        db.prepare('DELETE FROM email_checks WHERE name=?').run(name);
      }
      audit(user.name,action === 'add' ? 'Thêm tài khoản' : 'Đổi quyền',name + ' · ' + body.role);
    } else throw new AppError('action','Thao tác không hợp lệ.');
    return jsonResponse({ ok: true });
  } catch (e) { return errorResponse(e); }
}
