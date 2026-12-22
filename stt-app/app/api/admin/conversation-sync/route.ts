import { timingSafeEqual } from 'node:crypto';
import { requireUser } from '../../../../src/server/admin';
import { classifyConversation, queryConversations, TOPIC_CATALOG } from '../../../../src/server/adminAnalytics';
import { AppError, errorResponse, jsonResponse } from '../../../../src/server/errors';
import { boundedBody } from '../../../../src/server/http';
import { parseBatch, readReceivedChanges, readReceivedConversations, readSyncStatus, receiveBatch } from '../../../../src/server/receivedConversations';
import { syncLog } from '../../../../src/server/conversation-sync-log.mjs';

export const runtime = 'nodejs';
const maxBatchBytes = 160 * 1024;

export async function POST(request: Request) {
  const started = Date.now();
  let batchId: string | undefined;
  try {
    const token = process.env.PBL6_CONVERSATION_SYNC_TOKEN ?? '';
    if (process.env.PBL6_ADMIN_ONLY !== '1' || !/^[a-f0-9]{64}$/.test(token)) {
      throw new AppError('sync_disabled', 'Chưa bật đầu nhận hội thoại.', 404);
    }
    const provided = request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (request.headers.has('x-pbl6-funnel') || !provided ||
        !timingSafeEqual(Buffer.from(provided, 'hex'), Buffer.from(token, 'hex'))) {
      throw new AppError('sync_unauthorized', 'Pi chưa được xác thực.', 401);
    }
    if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
      throw new AppError('invalid_content_type', 'Lô hội thoại phải là JSON.', 415);
    }
    const bytes = await boundedBody(request, maxBatchBytes);
    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      throw new AppError('invalid_json', 'Lô hội thoại không phải JSON hợp lệ.');
    }
    const batch = parseBatch(payload);
    batchId = batch.batchId;
    if (batch.device !== (process.env.PBL6_CONVERSATION_SYNC_DEVICE ?? 'pi')) {
      throw new AppError('sync_unauthorized', 'Pi chưa được xác thực.', 401);
    }
    const results = receiveBatch(batch);
    const saved = results.filter(item => item.status === 'saved').length;
    const duplicates = results.filter(item => item.status === 'duplicate').length;
    const pending = results.length - saved - duplicates;
    const conflicts = results.filter(item => item.status === 'conflict').length;
    syncLog('homelab', conflicts ? 'error' : pending || duplicates ? 'warn' : 'info', 'batch_processed', {
      batchId, saved, duplicates, pending, conflicts, durationMs: Date.now() - started,
    });
    return jsonResponse({ device: batch.device, stream: batch.stream, batchId, results });
  } catch (error) {
    const code = error instanceof AppError ? error.code : 'storage_error';
    syncLog('homelab', 'error', 'batch_rejected', { batchId, code, durationMs: Date.now() - started });
    return errorResponse(error);
  }
}

export function GET(request: Request) {
  try {
    if (process.env.PBL6_ADMIN_ONLY !== '1') {
      throw new AppError('not_found', 'Không tìm thấy đường dẫn.', 404);
    }
    requireUser(request);
    const data = readReceivedConversations();
    const url = new URL(request.url);
    const id = url.searchParams.get('id');
    if (!id) {
      if (url.searchParams.get('view') === 'changes') {
        return jsonResponse({
          ...readReceivedChanges({
            kind: url.searchParams.get('kind'),
            source: url.searchParams.get('source'),
            from: url.searchParams.get('from'),
            to: url.searchParams.get('to'),
            page: url.searchParams.get('page'),
            pageSize: url.searchParams.get('pageSize'),
          }),
          syncStatus: readSyncStatus(),
        });
      }
      if (url.searchParams.get('paginated') === '1') {
        return jsonResponse({
          ...queryConversations(data ?? { conversations: [], messages: [] }, {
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
          }),
          syncStatus: readSyncStatus(),
        });
      }
      return jsonResponse(data?.conversations ?? []);
    }
    const conversation = data?.conversations.find(item => item.id === id);
    if (!conversation) throw new AppError('not_found', 'Không tìm thấy hội thoại.', 404);
    const messages = data?.messages.filter(item => item.conversationId === id) ?? [];
    const topic = classifyConversation(conversation, messages);
    return jsonResponse({
      conversation: { ...conversation, topic, topicLabel: TOPIC_CATALOG[topic].label },
      messages,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
