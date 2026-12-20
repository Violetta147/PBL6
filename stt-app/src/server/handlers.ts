import { execFile, spawn } from 'node:child_process';
import { audit, configured, current, requireUser } from './admin';
import { classifyConversation, queryConversations, TOPIC_CATALOG } from './adminAnalytics';
import { promisify } from 'node:util';
import { AppError, errorResponse, jsonResponse } from './errors';
import { boundedBody, requireLocalOrigin } from './http';
import { publicSettings, readSettings, runtimePlatform, updateSettings } from './settings';
import { readAudio } from './audio';
import { transcribe } from './deepgram';
import { MAX_AUDIO_BYTES } from '../contracts';
import {
  listConversations,
  getConversationWithMessages,
  createConversationWithFirstMessage,
  appendMessage,
  renameConversation,
  setConversationSharing,
  deleteConversations,
  readStorage,
} from './storage';
import { getRecorder } from './recorder';

export async function getSettings(request: Request): Promise<Response> {
  try {
    requireLocalOrigin(request);
    return jsonResponse(publicSettings(await readSettings()));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function putSettings(request: Request): Promise<Response> {
  try {
    requireLocalOrigin(request, true);
    let input: unknown;
    try {
      input = JSON.parse(new TextDecoder().decode(await boundedBody(request, 4096)));
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('json_invalid', 'Dữ liệu cấu hình không phải JSON hợp lệ.');
    }
    return jsonResponse(await updateSettings(input));
  } catch (error) {
    return errorResponse(error);
  }
}

// The production adapter always uses the official endpoint. Injection is for offline tests only.
export function makeTranscriptionHandler(deps = { readSettings, readAudio, transcribe }, authorize = (request: Request) => requireLocalOrigin(request, true)) {
  return async (request: Request): Promise<Response> => {
    let acquired = false;
    const state = globalThis as typeof globalThis & { pbl6SttBusy?: boolean };
    try {
      authorize(request);
      if (state.pbl6SttBusy) {
        throw new AppError('busy', 'Đang nhận dạng một file khác. Hãy chờ kết quả rồi gửi tiếp.', 409);
      }
      state.pbl6SttBusy = acquired = true;
      const settings = await deps.readSettings();
      if (!settings.apiKey) {
        throw new AppError('key_missing', 'Hãy nhập Deepgram API key trong Cài đặt trước khi nhận dạng.', 409);
      }
      const audio = await deps.readAudio(request);
      return jsonResponse(await deps.transcribe(audio, settings, request.signal));
    } catch (error) {
      return errorResponse(error);
    } finally {
      if (acquired) state.pbl6SttBusy = false;
    }
  };
}

type RouteContext<T> = { params: Promise<T> };

async function resolveParams<T>(context: RouteContext<T>): Promise<T> {
  return Promise.resolve(context.params);
}

const idempotentWrites = new Map<string, { fingerprint: string; status: number; payload: unknown }>();
function readIdempotent(key: unknown, fingerprint: string) {
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(key)) return null;
  const hit = idempotentWrites.get(key);
  if (!hit || hit.fingerprint !== fingerprint) return null;
  return hit;
}
function saveIdempotent(key: unknown, fingerprint: string, status: number, payload: unknown) {
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(key)) return;
  if (idempotentWrites.size >= 64) {
    const oldest = idempotentWrites.keys().next().value;
    if (oldest !== undefined) idempotentWrites.delete(oldest);
  }
  idempotentWrites.set(key, { fingerprint, status, payload });
}

// Conversation Handlers
export async function getConversationsHandler(request: Request): Promise<Response> {
  try {
    if (process.env.PBL6_ADMIN_ONLY === '1') requireUser(request);
    requireLocalOrigin(request);
    const url = new URL(request.url);
    if (url.searchParams.get('paginated') === '1') {
      const storage = await readStorage();
      return jsonResponse(queryConversations(storage, {
        q: url.searchParams.get('q'),
        topic: url.searchParams.get('topic'),
        source: url.searchParams.get('source'),
        from: url.searchParams.get('from'),
        to: url.searchParams.get('to'),
        hour: url.searchParams.get('hour'),
        depth: url.searchParams.get('depth'),
        sort: url.searchParams.get('sort'),
        page: url.searchParams.get('page'),
        pageSize: url.searchParams.get('pageSize'),
        maxPageSize: 1000,
      }));
    }
    const query = url.searchParams.get('query') || undefined;
    const filterDaysParam = url.searchParams.get('filterDays') || url.searchParams.get('olderThanDays');
    let olderThanDays: number | undefined;
    if (filterDaysParam) {
      const parsed = parseInt(filterDaysParam, 10);
      if (!isNaN(parsed) && parsed > 0) {
        olderThanDays = parsed;
      }
    }
    const conversations = await listConversations({ query, olderThanDays });
    return jsonResponse(conversations);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function postConversationHandler(request: Request): Promise<Response> {
  try {
    if (process.env.PBL6_ADMIN_ONLY === '1') requireUser(request);
    requireLocalOrigin(request, true);
    let body: any;
    try {
      body = JSON.parse(new TextDecoder().decode(await boundedBody(request, 65536)));
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('json_invalid', 'Dữ liệu tin nhắn không phải JSON hợp lệ.');
    }
    if (!body || typeof body !== 'object' || typeof body.text !== 'string') {
      throw new AppError('text_missing', 'Nội dung tin nhắn không hợp lệ.', 400);
    }
    const fp = `create:${body.text}`;
    const cached = readIdempotent(body.clientRequestId, fp);
    if (cached) return jsonResponse(cached.payload, cached.status);
    const result = await createConversationWithFirstMessage(body.text, body.sources, body.signGlosses, body.signSentence);
    saveIdempotent(body.clientRequestId, fp, 201, result);
    const actor = current(request);
    if (actor) audit(actor.name, 'Tạo hội thoại', result.conversation.id);
    return jsonResponse(result, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function getConversationHandler(
  request: Request,
  context: RouteContext<{ id: string }>
): Promise<Response> {
  try {
    requireLocalOrigin(request);
    if (process.env.PBL6_ADMIN_ONLY === '1') requireUser(request);
    const { id } = await resolveParams(context);
    const data = await getConversationWithMessages(id);
    if (!data) {
      throw new AppError('conversation_not_found', 'Không tìm thấy hội thoại.', 404);
    }
    const topic = classifyConversation(data.conversation, data.messages);
    return jsonResponse({
      conversation: { ...data.conversation, topic, topicLabel: TOPIC_CATALOG[topic].label },
      messages: data.messages,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function patchConversationHandler(
  request: Request,
  context: RouteContext<{ id: string }>
): Promise<Response> {
  try {
    requireLocalOrigin(request, true);
    if (process.env.PBL6_ADMIN_ONLY === '1') requireUser(request);
    const { id } = await resolveParams(context);
    let body: any;
    try {
      body = JSON.parse(new TextDecoder().decode(await boundedBody(request, 4096)));
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('json_invalid', 'Dữ liệu không phải JSON hợp lệ.');
    }
    if (body && typeof body === 'object' && Object.hasOwn(body, 'sharingEnabled')) {
      if (process.env.PBL6_ADMIN_ONLY === '1') {
        throw new AppError('local_only', 'Chỉ thay đổi chia sẻ từ kiosk.', 403);
      }
      if (typeof body.sharingEnabled !== 'boolean' || Object.hasOwn(body, 'title')) {
        throw new AppError('sharing_invalid', 'Trạng thái chia sẻ không hợp lệ.', 400);
      }
      return jsonResponse(await setConversationSharing(id, body.sharingEnabled));
    }
    if (!body || typeof body !== 'object' || typeof body.title !== 'string') {
      throw new AppError('title_invalid', 'Tên hội thoại không hợp lệ.', 400);
    }
    const actor = configured() ? requireUser(request) : undefined;
    const conv = await renameConversation(id, body.title);
    if (actor) audit(actor.name, 'Đổi tên hội thoại', id);
    return jsonResponse(conv);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function deleteConversationHandler(
  request: Request,
  context: RouteContext<{ id: string }>
): Promise<Response> {
  try {
    requireLocalOrigin(request, true);
    if (process.env.PBL6_ADMIN_ONLY === '1') requireUser(request);
    const { id } = await resolveParams(context);
    const actor = configured() ? requireUser(request) : undefined;
    const result = await deleteConversations([id]);
    if (actor && result.deletedCount) audit(actor.name, 'Xóa hội thoại', id);
    return jsonResponse({ deleted: result.deletedCount > 0, id });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function postMessageHandler(
  request: Request,
  context: RouteContext<{ id: string }>
): Promise<Response> {
  try {
    requireLocalOrigin(request, true);
    if (process.env.PBL6_ADMIN_ONLY === '1') requireUser(request);
    const { id } = await resolveParams(context);
    let body: any;
    try {
      body = JSON.parse(new TextDecoder().decode(await boundedBody(request, 65536)));
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('json_invalid', 'Dữ liệu tin nhắn không phải JSON hợp lệ.');
    }
    if (!body || typeof body !== 'object' || typeof body.text !== 'string') {
      throw new AppError('text_missing', 'Nội dung tin nhắn không hợp lệ.', 400);
    }
    const fp = `msg:${id}:${body.text}`;
    const cached = readIdempotent(body.clientRequestId, fp);
    if (cached) return jsonResponse(cached.payload, cached.status);
    const message = await appendMessage(id, body.text, body.sources, body.signGlosses, body.signSentence);
    saveIdempotent(body.clientRequestId, fp, 201, message);
    return jsonResponse(message, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function postBatchDeleteHandler(request: Request): Promise<Response> {
  try {
    if (process.env.PBL6_ADMIN_ONLY === '1') requireUser(request);
    requireLocalOrigin(request, true);
    let body: any;
    try {
      body = JSON.parse(new TextDecoder().decode(await boundedBody(request, 65536)));
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('json_invalid', 'Dữ liệu không phải JSON hợp lệ.');
    }
    if (!body || !Array.isArray(body.ids)) {
      throw new AppError('invalid_ids', 'Danh sách ID cần xóa không hợp lệ.', 400);
    }
    const targetIds = body.ids.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0);
    const actor = configured() ? requireUser(request) : undefined;
    const result = await deleteConversations(targetIds);
    if (actor) audit(actor.name, 'Xóa hàng loạt', String(result.deletedCount));
    return jsonResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}

// Recorder Handlers
export async function postRecordStartHandler(request: Request): Promise<Response> {
  try {
    requireLocalOrigin(request, true);
    let options: { deviceId?: string; maxDurationSeconds?: number } = {};
    if (request.body) {
      try {
        const raw = await boundedBody(request, 4096);
        if (raw.length > 0) {
          const text = new TextDecoder().decode(raw).trim();
          if (text) {
            options = JSON.parse(text);
          }
        }
      } catch (error) {
        if (error instanceof AppError && error.code === 'body_empty') {
          // Empty body is permitted for record start
        } else if (error instanceof AppError) {
          throw error;
        } else {
          throw new AppError('json_invalid', 'Dữ liệu tùy chọn thu âm không phải JSON hợp lệ.');
        }
      }
    }
    const recorder = getRecorder();
    const state = await recorder.start(options);
    return jsonResponse({ success: true, state });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function postRecordStopHandler(request: Request): Promise<Response> {
  try {
    requireLocalOrigin(request, true);
    const contentType = request.headers.get('content-type') || '';
    if (contentType.startsWith('multipart/form-data')) {
      const settings = await readSettings();
      if (!settings.apiKey) {
        throw new AppError('key_missing', 'Hãy nhập Deepgram API key trong Cài đặt trước khi nhận dạng.', 409);
      }
      const bytes = await boundedBody(request, MAX_AUDIO_BYTES + 128 * 1024);
      let form: FormData;
      try {
        form = await new Response(bytes as BodyInit, { headers: { 'Content-Type': contentType } }).formData();
      } catch {
        throw new AppError('upload_invalid', 'Không đọc được dữ liệu tải lên.');
      }
      const fileEntry = form.get('audio') || form.get('file');
      if (!fileEntry || typeof fileEntry === 'string') {
        throw new AppError('file_required', 'Hãy gửi kèm file audio WAV cần nhận dạng.');
      }
      const file = fileEntry as File;
      if (!file.size) {
        throw new AppError('audio_empty', 'File audio trống.');
      }
      const audioBytes = new Uint8Array(await file.arrayBuffer());
      const result = await transcribe(
        { name: 'recording.wav', bytes: audioBytes, contentType: 'audio/wav' },
        settings,
        request.signal
      );
      return jsonResponse({
        success: true,
        transcript: result.text,
        durationMs: Math.round((result.audioSeconds || 0) * 1000),
      });
    }

    const recorder = getRecorder();
    const result = await recorder.stop();
    return jsonResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function postRecordCancelHandler(request: Request): Promise<Response> {
  try {
    requireLocalOrigin(request, true);
    const recorder = getRecorder();
    const result = await recorder.cancel();
    return jsonResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function getRecordStatusHandler(request: Request): Promise<Response> {
  try {
    requireLocalOrigin(request);
    const recorder = getRecorder();
    return jsonResponse(recorder.getState());
  } catch (error) {
    return errorResponse(error);
  }
}

// Microphones Handler
export async function getMicrophonesHandler(request: Request): Promise<Response> {
  try {
    requireLocalOrigin(request);
    const recorder = getRecorder();
    const devices = await recorder.listMicrophones();
    const settings = await readSettings();
    const logLine = `[Devices] Enumerated ${devices.length} microphone(s): ${devices.map(d => d.name).join(', ')}`;
    console.log(logLine);
    try { process.stdout.write(logLine + '\n'); } catch {}
    return jsonResponse({ devices, selectedId: settings.selectedMicrophoneId });
  } catch (error) {
    const errLine = `[Devices] Failed to enumerate microphones: ${error}`;
    console.error(errLine);
    try { process.stderr.write(errLine + '\n'); } catch {}
    return errorResponse(error);
  }
}

const execFileAsync = promisify(execFile);
let oskVisibleState = false;

function buildDesktopDbusEnv(): NodeJS.ProcessEnv {
  const uid = typeof process.getuid === 'function' ? process.getuid() : 1000;
  const runtimeDir = process.env.XDG_RUNTIME_DIR || `/run/user/${uid}`;
  return {
    ...process.env,
    XDG_RUNTIME_DIR: runtimeDir,
    DBUS_SESSION_BUS_ADDRESS:
      process.env.DBUS_SESSION_BUS_ADDRESS || `unix:path=${runtimeDir}/bus`,
    WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY || 'wayland-0',
  };
}

async function callSqueekboardSetVisible(visible: boolean, env: NodeJS.ProcessEnv): Promise<void> {
  const val = visible ? 'true' : 'false';
  try {
    await execFileAsync(
      'gdbus',
      [
        'call',
        '--session',
        '--dest',
        'sm.puri.OSK0',
        '--object-path',
        '/sm/puri/OSK0',
        '--method',
        'sm.puri.OSK0.SetVisible',
        val,
      ],
      { env, timeout: 1500 }
    );
  } catch {
    await execFileAsync(
      'busctl',
      ['--user', 'call', 'sm.puri.OSK0', '/sm/puri/OSK0', 'sm.puri.OSK0', 'SetVisible', 'b', val],
      { env, timeout: 1500 }
    );
  }
}

async function setSqueekboardVisible(
  visible: boolean
): Promise<{ visible: boolean; supported: boolean }> {
  oskVisibleState = Boolean(visible);
  const isTest = Boolean(process.env.NODE_TEST_CONTEXT);
  if (runtimePlatform() !== 'linux' || isTest) {
    return { visible: oskVisibleState, supported: false };
  }

  const env = buildDesktopDbusEnv();
  try {
    await callSqueekboardSetVisible(oskVisibleState, env);
    return { visible: oskVisibleState, supported: true };
  } catch (err) {
    console.error('[OSK] initial D-Bus SetVisible failed:', err);
    if (oskVisibleState) {
      try {
        const child = spawn('squeekboard', [], { env, detached: true, stdio: 'ignore' });
        child.unref();
        await new Promise((resolve) => setTimeout(resolve, 250));
        await callSqueekboardSetVisible(true, env);
        return { visible: oskVisibleState, supported: true };
      } catch (spawnErr) {
        console.error('[OSK] retry after spawning squeekboard failed:', spawnErr);
      }
    }
    return { visible: oskVisibleState, supported: true };
  }
}

export async function getOskHandler(request: Request): Promise<Response> {
  try {
    requireLocalOrigin(request);
    const isTest = Boolean(process.env.NODE_TEST_CONTEXT);
    let supported = false;
    if (runtimePlatform() === 'linux' && !isTest) {
      try {
        const { stdout } = await execFileAsync(
          'gdbus',
          [
            'call',
            '--session',
            '--dest',
            'sm.puri.OSK0',
            '--object-path',
            '/sm/puri/OSK0',
            '--method',
            'org.freedesktop.DBus.Properties.Get',
            'sm.puri.OSK0',
            'Visible',
          ],
          { env: buildDesktopDbusEnv(), timeout: 1000 }
        );
        oskVisibleState = stdout.includes('true');
        supported = true;
      } catch {
        supported = false;
      }
    }
    return jsonResponse({ visible: oskVisibleState, supported });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function postOskHandler(request: Request): Promise<Response> {
  try {
    requireLocalOrigin(request, true);
    let targetVisible = !oskVisibleState;
    if (request.body) {
      let raw = '';
      try {
        raw = new TextDecoder().decode(await boundedBody(request, 1024)).trim();
      } catch (error) {
        if (!(error instanceof AppError && error.code === 'body_empty')) {
          throw error;
        }
      }
      if (raw) {
        let body: unknown;
        try {
          body = JSON.parse(raw);
        } catch {
          throw new AppError('json_invalid', 'Dữ liệu điều khiển bàn phím không phải JSON hợp lệ.');
        }
        if (body && typeof body === 'object' && 'visible' in body) {
          const val = (body as { visible?: unknown }).visible;
          if (typeof val === 'boolean') {
            targetVisible = val;
          }
        }
      }
    }
    const result = await setSqueekboardVisible(targetVisible);
    return jsonResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}

// Keep a clear migration response for older clients without accessing Pi audio hardware.
export function phoneOnly() {
  return errorResponse(new AppError('phone_only', 'Dùng micro trên điện thoại đã ghép trong Đồng hành.', 410));
}
