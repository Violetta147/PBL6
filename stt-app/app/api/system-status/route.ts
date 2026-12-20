import { AppError, errorResponse, jsonResponse } from '../../../src/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function systemStatusBaseUrl(): string {
  return (process.env.PBL6_SYSTEM_STATUS_URL || 'http://127.0.0.1:18768').replace(/\/+$/, '');
}

export async function GET() {
  try {
    if (process.env.PBL6_ADMIN_ONLY === '1') {
      throw new AppError('not_found', 'Không tìm thấy đường dẫn.', 404);
    }
    try {
      const res = await fetch(`${systemStatusBaseUrl()}/api/system-status`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(800),
      });
      if (!res.ok) return jsonResponse({ available: false });
      const data = await res.json();
      if (!data || typeof data !== 'object') return jsonResponse({ available: false });
      return jsonResponse(data);
    } catch {
      return jsonResponse({ available: false });
    }
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    if (process.env.PBL6_ADMIN_ONLY === '1') {
      throw new AppError('not_found', 'Không tìm thấy đường dẫn.', 404);
    }
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return jsonResponse({ ok: false });
    }
    const payload = {
      recording: Boolean(body.recording),
      translating: Boolean(body.translating),
      speaking: Boolean(body.speaking),
      wsConnected: body.wsConnected === undefined ? true : Boolean(body.wsConnected),
    };
    try {
      const res = await fetch(`${systemStatusBaseUrl()}/api/kiosk-activity`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(800),
      });
      return jsonResponse({ ok: res.ok });
    } catch {
      return jsonResponse({ ok: false });
    }
  } catch (error) {
    return errorResponse(error);
  }
}
