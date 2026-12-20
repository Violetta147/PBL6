import { adminLog, requireUser } from '../../../../src/server/admin';
import { computeOverviewAnalytics } from '../../../../src/server/adminAnalytics';
import { monitoredDevice } from '../../../../src/server/deviceMonitor';
import { readStorage } from '../../../../src/server/storage';
import { readReceivedConversations } from '../../../../src/server/receivedConversations';
import { errorResponse, jsonResponse } from '../../../../src/server/errors';
import { MESSAGE_SOURCES } from '../../../../src/contracts';

export const runtime = 'nodejs';

const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short' });

export async function GET(request: Request) {
  try {
    requireUser(request);
    const url = new URL(request.url);
    if (url.searchParams.has('live')) {
      try {
        const response = await fetch(monitoredDevice() + '/api/state', {
          cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3000),
        });
        if (!response.ok) {
          adminLog('warn', 'live_device_http_error', { status: response.status });
          return jsonResponse({ offline: true, checkedAt: Date.now() });
        }
        const state = await response.json();
        return jsonResponse({
          running: state.running, draining: state.draining, segmenter_state: state.segmenter_state,
          queue_depth: state.queue_depth, capture_fps: state.capture_fps, pose_fps: state.pose_fps,
          turnCount: state.utterances?.length, last_error: state.last_error ? 'M2 báo lỗi' : null,
          vision_status: state.vision_status === 'online' || state.vision_status === 'offline'
            ? state.vision_status : 'unknown',
          checkedAt: Date.now(),
        });
      } catch (err) {
        adminLog('warn', 'live_device_unreachable', { reason: err instanceof Error ? err.name : 'unknown' });
        return jsonResponse({ offline: true, checkedAt: Date.now() });
      }
    }
    const data = process.env.PBL6_ADMIN_ONLY === '1' ? readReceivedConversations() : await readStorage();
    if (!data) {
      return jsonResponse({ device: monitoredDevice(), conversationStatsAvailable: false });
    }
    const { conversations, messages } = data;
    const now = Date.now();
    const days = Array.from({ length: 30 }, (_, index) => ({
      date: day.format(now - (29 - index) * 86400000),
      messages: 0,
      sign: 0,
    }));
    const byDay = new Map(days.map(entry => [entry.date, entry]));
    const sources = Object.fromEntries(MESSAGE_SOURCES.map(source => [source, 0]));
    for (const message of messages) {
      const date = Date.parse(message.createdAt);
      const entry = Number.isFinite(date) ? byDay.get(day.format(date)) : undefined;
      const fromSign = message.sources.includes('sign');
      if (entry) {
        entry.messages++;
        if (fromSign) entry.sign++;
      }
      for (const source of new Set(message.sources)) sources[source]++;
    }
    const bi = computeOverviewAnalytics(data, {
      days: url.searchParams.get('days'),
      from: url.searchParams.get('from'),
      to: url.searchParams.get('to'),
      topic: url.searchParams.get('topic'),
      hour: url.searchParams.get('hour'),
      nowMs: now,
    });
    return jsonResponse({
      device: monitoredDevice(),
      conversations: conversations.length,
      messages: messages.length,
      sources,
      days,
      bi,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
