import { randomUUID } from 'node:crypto';
import { adminLog } from './admin';
import { AppError } from './errors';

export const ALLOWED_SYNC_INTERVALS = [30, 60, 120, 300, 600, 900, 1800] as const;

export type SyncIntervalStatus = {
  configured: boolean;
  reachable: boolean;
  status: 'applied' | 'pending' | 'unconfigured' | 'unreachable';
  desiredSec: number | null;
  desiredChangeId: string | null;
  requestedAt: string | null;
  appliedSec: number | null;
  appliedChangeId: string | null;
  appliedAt: string | null;
};

let cachedToken: { url: string; user: string; token: string } | null = null;

function readConfig() {
  const url = (process.env.PBL6_TB_URL ?? '').trim().replace(/\/+$/, '');
  const username = (process.env.PBL6_TB_USERNAME ?? '').trim();
  const password = process.env.PBL6_TB_PASSWORD ?? '';
  const deviceId = (process.env.PBL6_TB_DEVICE_ID ?? '').trim();
  if (!url || !username || !password || !deviceId) return null;
  if (!/^https?:\/\//i.test(url) || !/^[0-9a-f-]{36}$/i.test(deviceId)) return null;
  return { url, username, password, deviceId };
}

async function login(cfg: NonNullable<ReturnType<typeof readConfig>>): Promise<string> {
  const response = await fetch(`${cfg.url}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: cfg.username, password: cfg.password }),
    signal: AbortSignal.timeout(4000),
    redirect: 'error',
  });
  if (!response.ok) {
    throw new AppError('tb_auth_failed', 'Không xác thực được với ThingsBoard.', 502);
  }
  const body = (await response.json()) as { token?: string };
  if (!body.token) {
    throw new AppError('tb_auth_failed', 'ThingsBoard không trả về phiên đăng nhập.', 502);
  }
  cachedToken = { url: cfg.url, user: cfg.username, token: body.token };
  return body.token;
}

async function tbFetch(
  cfg: NonNullable<ReturnType<typeof readConfig>>,
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  let token =
    cachedToken && cachedToken.url === cfg.url && cachedToken.user === cfg.username
      ? cachedToken.token
      : await login(cfg);

  const attempt = async (jwt: string) =>
    fetch(`${cfg.url}${path}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        'X-Authorization': `Bearer ${jwt}`,
      },
      signal: AbortSignal.timeout(4000),
      redirect: 'error',
    });

  let response = await attempt(token);
  if (response.status === 401) {
    cachedToken = null;
    token = await login(cfg);
    response = await attempt(token);
  }
  return response;
}

function parseAttributes(rows: unknown): Record<string, unknown> {
  if (!Array.isArray(rows)) return {};
  const map: Record<string, unknown> = {};
  for (const row of rows) {
    if (row && typeof row === 'object' && 'key' in row && 'value' in row) {
      map[String((row as { key: unknown }).key)] = (row as { value: unknown }).value;
    }
  }
  return map;
}

function toFiniteNumber(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function toOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export async function getSyncIntervalStatus(): Promise<SyncIntervalStatus> {
  const cfg = readConfig();
  if (!cfg) {
    return {
      configured: false,
      reachable: false,
      status: 'unconfigured',
      desiredSec: null,
      desiredChangeId: null,
      requestedAt: null,
      appliedSec: null,
      appliedChangeId: null,
      appliedAt: null,
    };
  }
  try {
    const sharedKeys = encodeURIComponent('sync_interval_sec,sync_interval_change_id,sync_interval_requested_at');
    const clientKeys = encodeURIComponent('sync_interval_applied_sec,sync_interval_applied_change_id,sync_interval_applied_at');
    const [sharedRes, clientRes] = await Promise.all([
      tbFetch(cfg, `/api/plugins/telemetry/DEVICE/${cfg.deviceId}/values/attributes/SHARED_SCOPE?keys=${sharedKeys}`),
      tbFetch(cfg, `/api/plugins/telemetry/DEVICE/${cfg.deviceId}/values/attributes/CLIENT_SCOPE?keys=${clientKeys}`),
    ]);
    if (!sharedRes.ok || !clientRes.ok) {
      adminLog('warn', 'tb_sync_interval_http_error', {
        sharedStatus: sharedRes.status,
        clientStatus: clientRes.status,
      });
      return {
        configured: true,
        reachable: false,
        status: 'unreachable',
        desiredSec: null,
        desiredChangeId: null,
        requestedAt: null,
        appliedSec: null,
        appliedChangeId: null,
        appliedAt: null,
      };
    }
    const shared = parseAttributes(await sharedRes.json());
    const client = parseAttributes(await clientRes.json());
    const desiredSec = toFiniteNumber(shared.sync_interval_sec);
    const desiredChangeId = toOptionalString(shared.sync_interval_change_id);
    const requestedAt = toOptionalString(shared.sync_interval_requested_at);
    const appliedSec = toFiniteNumber(client.sync_interval_applied_sec);
    const appliedChangeId = toOptionalString(client.sync_interval_applied_change_id);
    const appliedAt = toOptionalString(client.sync_interval_applied_at);
    const applied = Boolean(
      desiredChangeId &&
        appliedChangeId === desiredChangeId &&
        desiredSec !== null &&
        appliedSec === desiredSec
    );
    return {
      configured: true,
      reachable: true,
      status: applied ? 'applied' : 'pending',
      desiredSec,
      desiredChangeId,
      requestedAt,
      appliedSec,
      appliedChangeId,
      appliedAt,
    };
  } catch (error) {
    adminLog('warn', 'tb_sync_interval_unreachable', {
      reason: error instanceof Error ? error.name : 'unknown',
    });
    return {
      configured: true,
      reachable: false,
      status: 'unreachable',
      desiredSec: null,
      desiredChangeId: null,
      requestedAt: null,
      appliedSec: null,
      appliedChangeId: null,
      appliedAt: null,
    };
  }
}

export async function setSyncInterval(intervalSec: unknown): Promise<SyncIntervalStatus> {
  const numeric = typeof intervalSec === 'number' ? intervalSec : Number(intervalSec);
  if (!Number.isSafeInteger(numeric) || !(ALLOWED_SYNC_INTERVALS as readonly number[]).includes(numeric)) {
    throw new AppError('invalid_interval', 'Chu kỳ đồng bộ không hợp lệ.');
  }
  const cfg = readConfig();
  if (!cfg) {
    throw new AppError('tb_unconfigured', 'Chưa cấu hình kết nối ThingsBoard.', 503);
  }
  const changeId = randomUUID();
  const requestedAt = new Date().toISOString();
  const response = await tbFetch(
    cfg,
    `/api/plugins/telemetry/DEVICE/${cfg.deviceId}/attributes/SHARED_SCOPE`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sync_interval_sec: numeric,
        sync_interval_change_id: changeId,
        sync_interval_requested_at: requestedAt,
      }),
    }
  );
  if (!response.ok) {
    adminLog('warn', 'tb_set_sync_interval_failed', { status: response.status });
    throw new AppError('tb_unavailable', 'Không gửi được yêu cầu chu kỳ mới tới ThingsBoard.', 502);
  }
  return getSyncIntervalStatus();
}

export function resetThingsboardTokenCacheForTest() {
  cachedToken = null;
}
