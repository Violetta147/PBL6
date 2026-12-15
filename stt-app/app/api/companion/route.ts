import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { AppError, errorResponse, jsonResponse } from '../../../src/server/errors';
import { boundedBody, requireCompanionReadOrigin, requireLocalOrigin } from '../../../src/server/http';
import { makeTranscriptionHandler } from '../../../src/server/handlers';
import { readSettings } from '../../../src/server/settings';
import { appendMessage, createConversationWithFirstMessage, getConversationWithMessages } from '../../../src/server/storage';
import { PUBLIC_ORIGIN, invitationOrigin, publicEnabled, preferences, savePreferences, mailReady, sendInvitation } from '../../../src/server/invitations';
import type { LiveState, Control } from '../../../src/lib/companion';

export const runtime = 'nodejs';

// One local kiosk, one phone. A new invitation or a process restart revokes the previous grant.
type Link = {
  kiosk: string; phone?: string; code: string; secret: string; attempts: number; expires: number;
  conversationId: string | null; revision: number; writing: boolean; heartbeat: number;
  live?: LiveState; control?: Control;
};
let link: Link | undefined;
const urlFor = (pair: Link) => invitationOrigin() + '/companion#join=' + pair.secret;

function denied(): never {
  throw new AppError('pair_required', 'Liên kết hoặc mã đã hết hạn, đã được dùng hoặc không hợp lệ. Hãy ghép lại trên thiết bị chính.', 403);
}

export async function POST(request: Request) {
  try {
    const origin = request.headers.get('origin');
    const host = request.headers.get('host');
    if (!origin || !host || process.env.PBL6_ADMIN_ONLY === '1') denied();
    const internet = origin === PUBLIC_ORIGIN && origin === 'https://' + host;
    if (internet) {
      if (!publicEnabled()) denied();
    } else if (origin === 'https://' + host) {
      requireCompanionReadOrigin(new Request(origin, { headers: { host, origin } }));
    } else {
      requireLocalOrigin(request, true);
    }
    const local = () => { if (internet) denied(); requireLocalOrigin(request, true); };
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
    if (action === 'preferences' || action === 'save' || action === 'test') {
      local();
      const settings = action === 'save' ? await savePreferences(await read()) : await preferences();
      if (action === 'test') {
        if (!settings.recipient) throw new AppError('recipient', 'Hãy lưu địa chỉ email trước.');
        await sendInvitation(settings.recipient);
      }
      return jsonResponse({ ...settings, ready: mailReady(), origin: invitationOrigin() });
    }
    if (action === 'invite') {
      local();
      const { conversationId, automatic } = await read();
      const email = await preferences();
      if (automatic && !email.enabled) return jsonResponse({ skipped: true });
      if (conversationId !== null && (typeof conversationId !== 'string' || !await getConversationWithMessages(conversationId))) denied();
      if (link?.writing) throw new AppError('busy', 'Đang lưu tin nhắn. Hãy thử lại.', 409);
      link = { kiosk: randomUUID(), code: String(randomInt(100000, 1000000)), attempts: 5,
        secret: randomBytes(32).toString('base64url'), expires: Date.now() + 300000,
        heartbeat: Date.now(), conversationId, revision: 0, writing: false };
      return jsonResponse({ token: link.kiosk, code: link.code, url: urlFor(link), expires: link.expires,
        email: email.enabled && mailReady(), publicLink: publicEnabled() });
    }
    const current = link;
    if (!current) denied();
    function valid() {
      if (!current || link !== current || current.expires <= Date.now() || Date.now() - current.heartbeat > 45000) denied();
    }
    valid();
    if (action === 'pair') {
      const body = await read();
      valid();
      if (current.phone) denied();
      // Public requests must prove possession of the high-entropy QR/email secret.
      if (body.secret !== current.secret && (internet || body.secret !== undefined ||
          current.attempts-- <= 0 || current.code !== body.code)) denied();
      current.phone = randomUUID();
      current.expires = Date.now() + 3600000;
      current.secret = current.code = '';
      return jsonResponse({ token: current.phone });
    }
    const kiosk = token === current.kiosk;
    if (kiosk) { local(); current.heartbeat = Date.now(); }
    else if (!token || token !== current.phone) denied();
    if (action === 'disconnect') {
      link = undefined;
      return jsonResponse({ ok: true });
    }
    if (action === 'email' && kiosk) {
      const settings = await preferences();
      valid();
      if (!settings.enabled || current.phone) denied();
      await sendInvitation(settings.recipient, urlFor(current));
      return jsonResponse({ accepted: true });
    }
    if (action === 'audio' && !kiosk) {
      return makeTranscriptionHandler(undefined, valid)(request);
    }
    if (action === 'control' && !kiosk) {
      const body = await read();
      valid();
      const live = current.live;
      if (!live || !live.connected || live.draining || body.session !== live.session || current.control)
        throw new AppError('stale', 'Trạng thái đã thay đổi. Hãy thử lại.', 409);
      if (body.kind === 'pick') {
        const item = live.glosses.find(g => g.segmentId === body.id);
        if (!item?.top3.some(c => c.label_id === body.label)) denied();
        current.control = { kind: 'pick', session: live.session, id: item.segmentId, label: body.label };
      } else denied();
      return jsonResponse({ ok: true });
    }
    if (action === 'send') {
      const body = await read();
      valid();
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
    else if (kiosk && current.phone && request.body) {
      const { live } = await read();
      valid();
      if (live && Array.isArray(live.glosses)) current.live = live;
    }
    const revision = current.revision;
    const changed = request.headers.get('x-revision') !== String(revision);
    const data = changed && current.conversationId ? await getConversationWithMessages(current.conversationId) : null;
    if (changed && current.conversationId && !data) denied();
    const maxRecordSeconds = !kiosk && changed ? (await readSettings()).maxRecordSeconds : undefined;
    valid();
    const control = kiosk && action === 'sync' ? current.control : undefined;
    if (control) current.control = undefined;
    return jsonResponse({ paired: !!current.phone, revision, ...data, maxRecordSeconds,
      live: kiosk ? undefined : current.live, control });
  } catch (error) { return errorResponse(error); }
}
