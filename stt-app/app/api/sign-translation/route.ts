import { AppError, errorResponse, jsonResponse } from '../../../src/server/errors';
import { boundedBody, requireLocalOrigin } from '../../../src/server/http';
import { requestNeuralDraft, validGlossIds } from '../../../src/server/signTranslation';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
  try {
    requireLocalOrigin(request, true);
    const body = await boundedBody(request, 2048);
    let payload: { ids?: unknown } | null;
    try { payload = JSON.parse(new TextDecoder().decode(body)); }
    catch { throw new AppError('invalid_json', 'Yêu cầu dịch không hợp lệ.'); }
    if (!validGlossIds(payload?.ids)) throw new AppError('invalid_gloss_ids', 'Chuỗi mã gloss không hợp lệ.');
    return jsonResponse(await requestNeuralDraft(payload.ids, request.signal));
  } catch (error) {
    return errorResponse(error);
  }
}
