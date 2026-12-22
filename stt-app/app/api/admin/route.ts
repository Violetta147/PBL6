import { audit, configured, credentials, current, database, requireUser, sessionCookie, token } from '../../../src/server/admin';
import { AppError, errorResponse, jsonResponse } from '../../../src/server/errors';
import { boundedBody, isFunnelRequest, requireLocalOrigin } from '../../../src/server/http';
import { createHash } from 'node:crypto';
import { clearConversationsWith } from '../../../src/server/storage';
import { resendChange, activate, finishChange, invite, mailReady, requestReset, resetPassword, startChange } from '../../../src/server/passwordReset';
import { getSyncIntervalStatus, setSyncInterval } from '../../../src/server/thingsboardSync';

export const runtime = 'nodejs';

function canResetDatabase(request: Request) {
  return isFunnelRequest(request) ||
    (process.env.PBL6_ADMIN_ONLY === '1' && /^127\.0\.0\.1:\d+$/.test(request.headers.get('host') ?? ''));
}

function requireSetupCode(value: unknown) {
  if (process.env.PBL6_ADMIN_ONLY !== '1') return;
  const code = typeof value === 'string' ? value.trim() : '';
  if (!code || createHash('sha256').update(code).digest('hex') !== process.env.PBL6_SETUP_HASH)
    throw new AppError('setup_code', 'Cần mã khởi tạo của chủ homelab.', 403);
}

export async function GET(request: Request) {
  try {
    requireLocalOrigin(request);
    const account = current(request);
    const user = account && { ...account,
      hasEmail: Boolean(database().prepare('SELECT 1 FROM recovery WHERE name=?').get(account.name)) };
    const url = new URL(request.url);
    if (url.searchParams.get('syncConfig') === '1') {
      requireUser(request);
      return jsonResponse({ syncConfig: await getSyncIntervalStatus() });
    }
    if (!url.searchParams.has('details')) return jsonResponse({ setup: !configured(), user, needsCode: process.env.PBL6_ADMIN_ONLY === '1' });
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
    const accounts = view === 'accounts' || view === '1';
    const auditView = view === 'audit' || view === '1';

    const clampPage = (raw: string | null, totalPages: number) => {
      const n = Number(raw);
      return Number.isFinite(n) && n >= 1 ? Math.min(totalPages, Math.floor(n)) : 1;
    };
    const rawPageSize = Number(url.searchParams.get('pageSize'));
    const pageSize = Number.isFinite(rawPageSize) && rawPageSize >= 5 ? Math.min(100, Math.floor(rawPageSize)) : 15;

    let auditRows: unknown[] = [];
    let auditPagination = { page: 1, pageSize, total: 0, totalPages: 1 };
    if (auditView) {
      if (!url.searchParams.has('auditPage') && !url.searchParams.has('q') && !url.searchParams.has('sort')) {
        auditRows = db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 100').all();
        const total = Number((db.prepare('SELECT COUNT(*) AS n FROM audit').get() as { n: number })?.n ?? 0);
        auditPagination = { page: 1, pageSize: 100, total, totalPages: Math.max(1, Math.ceil(total / 100)) };
      } else {
        const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
        const whereSql = q ? 'WHERE lower(actor) LIKE ? OR lower(event) LIKE ? OR lower(target) LIKE ?' : '';
        const params = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [];
        const total = Number((db.prepare(`SELECT COUNT(*) AS n FROM audit ${whereSql}`).get(...params) as { n: number })?.n ?? 0);
        const totalPages = Math.max(1, Math.ceil(total / pageSize));
        const page = clampPage(url.searchParams.get('auditPage'), totalPages);
        const order = url.searchParams.get('sort') === 'time_asc' ? 'ASC' : 'DESC';
        auditRows = db.prepare(`SELECT * FROM audit ${whereSql} ORDER BY id ${order} LIMIT ? OFFSET ?`)
          .all(...params, pageSize, (page - 1) * pageSize);
        auditPagination = { page, pageSize, total, totalPages };
      }
    }

    let alertRows: unknown[] = [];
    let readingRows: unknown[] = [];
    let alertsPagination = { page: 1, pageSize, total: 0, totalPages: 1 };
    let readingsPagination = { page: 1, pageSize, total: 0, totalPages: 1 };
    let openAlertCount = 0;
    let resolvedAlertCount = 0;

    if (events) {
      const counts = db.prepare(`
        SELECT
          SUM(CASE WHEN resolved IS NULL THEN 1 ELSE 0 END) AS openCount,
          SUM(CASE WHEN resolved IS NOT NULL AND resolved>=? THEN 1 ELSE 0 END) AS resolvedCount
        FROM alerts WHERE device=? AND (resolved IS NULL OR resolved>=?)
      `).get(start, device, start) as { openCount: number | null; resolvedCount: number | null } | undefined;
      openAlertCount = Number(counts?.openCount ?? 0);
      resolvedAlertCount = Number(counts?.resolvedCount ?? 0);

      const alertStatus = url.searchParams.get('alertStatus') ?? 'all';
      const alertSeverity = url.searchParams.get('alertSeverity') ?? 'all';
      const clauses = ['device=?', '(resolved IS NULL OR resolved>=?)'];
      const alertParams: (string | number)[] = [device, start];
      if (alertStatus === 'open') clauses.push('resolved IS NULL');
      else if (alertStatus === 'resolved') clauses.push('resolved IS NOT NULL');
      if (['offline', 'vision_offline', 'error'].includes(alertSeverity)) {
        clauses.push('state=?');
        alertParams.push(alertSeverity);
      }
      const alertWhere = clauses.join(' AND ');
      const totalAlerts = Number((db.prepare(`SELECT COUNT(*) AS n FROM alerts WHERE ${alertWhere}`).get(...alertParams) as { n: number })?.n ?? 0);

      if (!url.searchParams.has('alertPage') && alertStatus === 'all' && alertSeverity === 'all') {
        alertRows = db.prepare(`SELECT * FROM alerts WHERE ${alertWhere} ORDER BY id DESC LIMIT 100`).all(...alertParams);
        alertsPagination = { page: 1, pageSize: 100, total: totalAlerts, totalPages: Math.max(1, Math.ceil(totalAlerts / 100)) };
      } else {
        const totalPages = Math.max(1, Math.ceil(totalAlerts / pageSize));
        const page = clampPage(url.searchParams.get('alertPage'), totalPages);
        alertRows = db.prepare(`SELECT * FROM alerts WHERE ${alertWhere} ORDER BY id DESC LIMIT ? OFFSET ?`)
          .all(...alertParams, pageSize, (page - 1) * pageSize);
        alertsPagination = { page, pageSize, total: totalAlerts, totalPages };
      }

      const totalReadings = Number((db.prepare('SELECT COUNT(*) AS n FROM readings WHERE device=? AND time>=?').get(device, start) as { n: number })?.n ?? 0);
      if (!url.searchParams.has('readingPage')) {
        readingRows = db.prepare('SELECT * FROM readings WHERE device=? AND time>=? ORDER BY id DESC LIMIT 100').all(device, start);
        readingsPagination = { page: 1, pageSize: 100, total: totalReadings, totalPages: Math.max(1, Math.ceil(totalReadings / 100)) };
      } else {
        const totalPages = Math.max(1, Math.ceil(totalReadings / pageSize));
        const page = clampPage(url.searchParams.get('readingPage'), totalPages);
        readingRows = db.prepare('SELECT * FROM readings WHERE device=? AND time>=? ORDER BY id DESC LIMIT ? OFFSET ?')
          .all(device, start, pageSize, (page - 1) * pageSize);
        readingsPagination = { page, pageSize, total: totalReadings, totalPages };
      }
    }

    return jsonResponse({
      users: accounts ? db.prepare("SELECT name,email FROM users LEFT JOIN recovery USING(name) WHERE role='admin' ORDER BY name").all() : [],
      mailReady: mailReady(),
      canResetDatabase: accounts && canResetDatabase(request),
      invites: accounts ? db.prepare('SELECT name,email,expires FROM invites ORDER BY expires DESC').all() : [],
      audit: auditRows,
      auditPagination,
      alerts: alertRows,
      alertsPagination,
      openAlertCount,
      resolvedAlertCount,
      readings: readingRows,
      readingsPagination,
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
    const name = typeof body.name === 'string' ? body.name.trim().toLowerCase() : '';
    const db = database();
    if (['startChange','resendChange'].includes(action) && !mailReady()) throw new AppError('mail','Chưa bật gửi thư.',503);
    if (action === 'activate') return jsonResponse({name:await activate(body.code,body.password)});
    if (action === 'resendChange' || action === 'startChange' || action === 'finishChange') {
      const self=requireUser(request);
      if (action==='startChange') await startChange(self.name,body.email,body.password);
      else if(action==='resendChange') await resendChange(self.name,body.email);
      else finishChange(self.name,body.code);
      return jsonResponse({ok:true});
    }
    if (action === 'forgot') {
      if (!mailReady()) throw new AppError('mail','Homelab chưa cấu hình gửi Gmail.',503);
      if (/^[a-z0-9._-]{3,40}$/.test(name)) void requestReset(name,undefined,isFunnelRequest(request)).catch(() => {});
      return jsonResponse({ok:true});
    }
    if (action === 'reset') {
      await resetPassword(body.code,body.password);
      return jsonResponse({ok:true});
    }
    if (action === 'setup' || action === 'login') {
      if (action === 'setup') requireSetupCode(body.code);
      await credentials(name, body.password, action);
      const response = jsonResponse({ ok: true });
      response.headers.set('Set-Cookie', sessionCookie(name, request));
      audit(name, action === 'setup' ? 'Tạo quản trị viên đầu tiên' : 'Đăng nhập');
      return response;
    }
    const user = requireUser(request);
    if (action === 'resetDatabase') {
      if (!canResetDatabase(request)) throw new AppError('local_only', 'Mở Web Admin qua đường quản trị riêng.', 403);
      if (body.confirmation !== 'RESET') throw new AppError('confirmation', 'Nhập RESET để xác nhận.');
      requireSetupCode(body.code);
      await credentials(user.name, body.password, 'login');
      await clearConversationsWith(() => {
        requireUser(request);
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
          audit(user.name, 'Đặt lại Web Admin');
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      });
      const response = jsonResponse({ ok: true });
      response.headers.set('Set-Cookie', sessionCookie(undefined, request));
      return response;
    }
    if (action === 'logout') {
      db.prepare('DELETE FROM sessions WHERE token=?').run(token(request));
      audit(user.name,'Đăng xuất');
      const response = jsonResponse({ ok: true });
      response.headers.set('Set-Cookie', sessionCookie(undefined, request));
      return response;
    }
    if (action === 'invite') {
      if (!mailReady()) throw new AppError('mail','Chưa bật gửi thư.',503);
      await invite(user.name,name,body.email);
    } else if (action === 'cancelInvite') {
      db.prepare('DELETE FROM invites WHERE name=?').run(name);
      audit(user.name,'Thu hồi lời mời',name);
    } else if (action === 'ack') {
      if (!Number.isSafeInteger(body.id) || !db.prepare('UPDATE alerts SET acknowledged=? WHERE id=? AND acknowledged IS NULL').run(user.name,body.id).changes)
        throw new AppError('alert','Cảnh báo đã thay đổi. Hãy làm mới.');
      audit(user.name,'Xác nhận cảnh báo',String(body.id));
    } else if (action === 'setSyncInterval') {
      const syncConfig = await setSyncInterval(body.intervalSec);
      audit(user.name, 'Đổi chu kỳ đồng bộ', `${body.intervalSec}s`);
      return jsonResponse({ ok: true, syncConfig });
    } else if (action === 'add') {
      if (process.env.PBL6_ADMIN_ONLY === '1') throw new AppError('invite','Hãy gửi lời mời.',403);
      if (body.role !== undefined && body.role !== 'admin') throw new AppError('role','Quyền không hợp lệ.');
      await credentials(name,body.password,'add');
      audit(user.name,'Thêm tài khoản',name);
    } else throw new AppError('action','Thao tác không hợp lệ.');
    return jsonResponse({ ok: true });
  } catch (e) { return errorResponse(e); }
}
