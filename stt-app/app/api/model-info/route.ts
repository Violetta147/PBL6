import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { AppError, errorResponse, jsonResponse } from '../../../src/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function readJsonUrl(url: string, timeoutMs: number): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const data = await res.json();
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function GET() {
  try {
    if (process.env.PBL6_ADMIN_ONLY === '1') {
      throw new AppError('not_found', 'Không tìm thấy đường dẫn.', 404);
    }
    const [kioskHealth, activeRaw] = await Promise.all([
      readJsonUrl('http://127.0.0.1:8765/api/health', 1200),
      readFile(join(homedir(), 'pbl6-iot-lab', 'device', 'models', 'active.json'), 'utf8').catch(() => null),
    ]);
    const modelObj = kioskHealth?.model as { model_id?: unknown } | undefined;
    const signingModel = typeof modelObj?.model_id === 'string' ? modelObj.model_id : null;
    let otaVersion: string | null = null;
    if (activeRaw) {
      try {
        const parsed = JSON.parse(activeRaw) as { active?: { version?: unknown } | null };
        otaVersion = typeof parsed?.active?.version === 'string' ? parsed.active.version : '07b-bundled';
      } catch {
        otaVersion = null;
      }
    }
    return jsonResponse({ signingModel, otaVersion });
  } catch (error) {
    return errorResponse(error);
  }
}
