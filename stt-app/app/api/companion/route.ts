import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { AppError, errorResponse, jsonResponse } from '../../../src/server/errors';
import { boundedBody, requireCompanionReadOrigin, requireLocalOrigin } from '../../../src/server/http';
import { makeTranscriptionHandler } from '../../../src/server/handlers';
import { readSettings } from '../../../src/server/settings';
import { correctClosedTurn, requestNeuralDraft, validGlossIds } from '../../../src/server/signTranslation';
import { saveSignTurn, finishSignTranslation, appendMessage, createConversationWithFirstMessage, getConversationWithMessages } from '../../../src/server/storage';
import { PUBLIC_ORIGIN, invitationOrigin, publicEnabled, preferences, savePreferences, mailReady, sendInvitation } from '../../../src/server/invitations';
import { textToSignEnabled } from '../../../src/server/textToSign';
import { confirmSignDraft, preflightSignDraft, requestIdValid, type SignDraftState } from '../../../src/server/textToSignDraft';
import type { LiveState } from '../../../src/lib/companion';

export const runtime = 'nodejs';

// One local kiosk, one phone. A new invitation or a process restart revokes the previous grant.
type Link = {
  kiosk: string; phone?: string; code: string; secret: string; attempts: number; expires: number;
  conversationId: string | null; revision: number; writing: boolean; heartbeat: number;
  live?: LiveState;
  signDraft?: SignDraftState;
  sentSignRequests?: Map<string, string>;
  signPlaybackNotice?: string;
};
let link: Link | undefined;
// The laptop worker accepts one generation at a time and rejects concurrent requests.
// Only translations wait on this promise. Recognition, turn writes and sync stay independent.
let worker: Promise<unknown> = Promise.resolve();
const translations = new Map<string, Promise<Awaited<ReturnType<typeof finishSignTranslation>>>>();

async function translateTurn(conversationId: string, messageId: string) {
  const data = await getConversationWithMessages(conversationId);
  const message = data?.messages.find(m => m.id === messageId);
  if (!message?.signTurn || !message.signGlosses) throw new AppError('missing_turn', 'Không tìm thấy lượt ký.', 404);
  if (message.signTurn.status !== 'pending') return message;
  const ids = message.signGlosses.map(g => g.labelId);
  const result = validGlossIds(ids)
    ? await requestNeuralDraft(ids, AbortSignal.timeout(5000))
    : { status: 'unavailable' as const };
  const updated = await finishSignTranslation(conversationId, messageId, result);
  if (link?.conversationId === conversationId) link.revision++;
  return updated;
}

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
    // Only the local kiosk can publish a recognizer event or request a stored turn translation.
    if (action === 'translate') {
      local();
      const { conversationId, messageId } = await read();
      if (typeof conversationId !== 'string' || typeof messageId !== 'string') denied();
      const key = JSON.stringify([conversationId, messageId]);
      if (!translations.has(key)) {
        const task = worker.then(() => translateTurn(conversationId, messageId));
        worker = task.catch(() => {});
        translations.set(key, task.finally(() => translations.delete(key)));
      }
      return jsonResponse(await translations.get(key));
    }
    if (action === 'turn') {
      local();
      const { session, glosses, conversationId, c1 } = await read();
      if (conversationId !== null && typeof conversationId !== 'string') denied();
      const pair = token ? current : undefined;
      if (token && (!pair || pair.kiosk !== token || pair !== link || pair.expires <= Date.now())) denied();
      if (pair?.writing) throw new AppError('busy', 'Đang lưu tin nhắn.', 409);
      if (pair) pair.writing = true;
      try {
        const result = await saveSignTurn(pair ? pair.conversationId : conversationId, session, await correctClosedTurn(glosses, c1));
        if (pair && (pair.conversationId === result.conversation.id || !pair.conversationId)) {
          pair.conversationId = result.conversation.id;
          pair.revision++;
        }
        return jsonResponse(result);
      } finally { if (pair) pair.writing = false; }
    }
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
    if (action === 'sign-preflight' && !kiosk) {
      const body = await read();
      valid();
      if (current.writing) throw new AppError('busy', 'Đang lưu tin nhắn.', 409);
      current.writing = true;
      try {
        const result = await preflightSignDraft(current.signDraft ??= {}, current.conversationId, body);
        valid();
        return jsonResponse(result);
      } finally { current.writing = false; }
    }
    if (action === 'sign-playback-error' && kiosk && textToSignEnabled()) {
      const { messageId } = await read();
      const data = current.conversationId && await getConversationWithMessages(current.conversationId);
      valid();
      if (!data || !data.messages.some(m => m.id === messageId && m.textToSign?.status === 'ready')) denied();
      current.signPlaybackNotice = messageId;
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
        const planned = !kiosk && (body.ticket !== undefined || body.mode !== undefined);
        const requestId = planned ? body.requestId : undefined;
        if (planned && !requestIdValid(requestId)) throw new AppError('invalid', 'Mã gửi không hợp lệ.');
        const sent = planned ? (current.sentSignRequests ??= new Map()) : undefined;
        const signature = sent && createHash('sha256').update(JSON.stringify([body.ticket, body.text, body.mode])).digest('hex');
        if (sent?.has(requestId)) {
          if (sent.get(requestId) !== signature) throw new AppError('invalid', 'Mã gửi đã được sử dụng.', 409);
        } else {
          const metadata = planned ? await confirmSignDraft(current.signDraft ?? {}, current.conversationId, body) : undefined;
          valid();
          if (current.conversationId) {
            await appendMessage(current.conversationId, body.text, sources, glosses, sentence, metadata);
          } else {
            const result = await createConversationWithFirstMessage(body.text, sources, glosses, sentence, metadata);
            current.conversationId = result.conversation.id;
          }
          if (sent) {
            if (sent.size >= 128) sent.delete(sent.keys().next().value!);
            sent.set(requestId, signature!);
            current.signDraft = undefined;
          }
          current.revision++;
        }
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
    const messages = kiosk ? data?.messages : data?.messages.map(({ textToSign: _privatePlan, ...message }) => message);
    return jsonResponse({ paired: !!current.phone, revision, ...data, messages, maxRecordSeconds,
      ...(textToSignEnabled() ? { textToSign: true, signPlaybackNotice: kiosk ? undefined : current.signPlaybackNotice } : {}),
      live: kiosk ? undefined : current.live });
  } catch (error) { return errorResponse(error); }
}
