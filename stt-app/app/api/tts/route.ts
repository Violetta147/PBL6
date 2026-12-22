import { AppError, errorResponse } from '../../../src/server/errors';
import { boundedBody, requireLocalOrigin } from '../../../src/server/http';
import { synthesizeSpeech } from '../../../src/server/tts';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    if (process.env.PBL6_ADMIN_ONLY === '1') {
      throw new AppError('not_found', 'Không tìm thấy đường dẫn.', 404);
    }
    requireLocalOrigin(request, true);
    let body: { text?: unknown };
    try {
      body = JSON.parse(new TextDecoder().decode(await boundedBody(request, 4096)));
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('json_invalid', 'Dữ liệu đọc loa không phải JSON hợp lệ.', 400);
    }
    const result = await synthesizeSpeech(body?.text);
    return new Response(result.bytes as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': result.contentType,
        'Cache-Control': 'no-store',
        'X-TTS-Engine': result.engine,
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
