import { randomInt, randomUUID } from 'node:crypto';
import { AppError, errorResponse, jsonResponse } from '../../../src/server/errors';
import { boundedBody, requireCompanionReadOrigin, requireLocalOrigin } from '../../../src/server/http';
import { makeTranscriptionHandler } from '../../../src/server/handlers';
import { readSettings } from '../../../src/server/settings';
import { appendMessage, createConversationWithFirstMessage, getConversationWithMessages } from '../../../src/server/storage';

export const runtime = 'nodejs';

// One local kiosk, one phone. Restarting the standalone server drops all grants.
type Link = {
  kiosk: string; phone?: string; code: string; attempts: number; expires: number;
  conversationId: string | null; revision: number; writing: boolean;
};
let link: Link | undefined;

function denied(): never {
  throw new AppError('pair_required', 'Mã không đúng hoặc đã hết hạn. Hãy ghép lại với thiết bị chính.', 403);
}

export async function POST(request: Request) {
  try {
    const origin = request.headers.get('origin');
    const host = request.headers.get('host');
    if (!origin || !host) denied();
    if (origin === 'https://' + host) {
      // The TLS proxy preserves Host while the internal Next server speaks HTTP.
      requireCompanionReadOrigin(new Request(origin, { headers: { host, origin } }));
    } else {
      requireLocalOrigin(request, true);
    }
    const action = new URL(request.url).searchParams.get('action');
    const token = request.headers.get('x-pair-token');
    const read = async () => {
      const bytes = await boundedBody(request, 65536);
      try {
        const value = JSON.parse(new TextDecoder().decode(bytes));
        if (value && typeof value === 'object' && !Array.isArray(value)) return value;
      } catch { /* invalid payload */ }
      throw new AppError('invalid', 'Dữ liệu không hợp lệ.');
    };
    if (action === 'invite') {
      requireLocalOrigin(request, true);
      const { conversationId } = await read();
      if (conversationId !== null && (typeof conversationId !== 'string' || !await getConversationWithMessages(conversationId))) denied();
      link = { kiosk: randomUUID(), code: String(randomInt(100000, 1000000)), attempts: 5,
        expires: Date.now() + 120000, conversationId, revision: 0, writing: false };
      return jsonResponse({ token: link.kiosk, code: link.code });
    }
    const current = link;
    if (!current || current.expires <= Date.now()) denied();
    if (action === 'pair') {
      const { code } = await read();
      if (current !== link || current.expires <= Date.now() || current.phone || current.attempts-- <= 0 || current.code !== code) denied();
      current.phone = randomUUID();
      current.expires = Date.now() + 3600000;
      return jsonResponse({ token: current.phone });
    }
    const kiosk = token === current.kiosk;
    if (kiosk) requireLocalOrigin(request, true);
    else if (!token || token !== current.phone) denied();
    if (action === 'disconnect') {
      link = undefined;
      return jsonResponse({ ok: true });
    }
    if (action === 'audio' && !kiosk) {
      return makeTranscriptionHandler(undefined, () => {
        if (link !== current || token !== current.phone) denied();
      })(request);
    }
    if (action === 'send') {
      const body = await read();
      if (current !== link || current.expires <= Date.now()) denied();
      if (typeof body.text !== 'string' || body.text.length > 4000) throw new AppError('invalid', 'Nội dung không hợp lệ.');
      if (current.writing) throw new AppError('busy', 'Đang lưu tin nhắn khác. Hãy gửi lại.', 409);
      current.writing = true;
      try {
        const sources = kiosk ? body.sources : ['voice'];
        const glosses = kiosk ? body.signGlosses : undefined;
        const sentence = kiosk ? body.signSentence : undefined;
        if (current.conversationId) {
          await appendMessage(current.conversationId, body.text, sources, glosses, sentence);
        } else {
          const result = await createConversationWithFirstMessage(body.text, sources, glosses, sentence);
          current.conversationId = result.conversation.id;
        }
        current.revision++;
      } finally { current.writing = false; }
    } else if (action !== 'sync') denied();
    const revision = current.revision;
    const changed = request.headers.get('x-revision') !== String(revision);
    const data = changed && current.conversationId ? await getConversationWithMessages(current.conversationId) : null;
    if (changed && current.conversationId && !data) denied();
    return jsonResponse({ paired: !!current.phone, revision, ...data,
      maxRecordSeconds: !kiosk && changed ? (await readSettings()).maxRecordSeconds : undefined });
  } catch (error) { return errorResponse(error); }
}
