import type { Message } from '../contracts';

export const SIGN_QUEUE_LIMIT = 12;

export function canReplaySign(message: Message) {
  return message.sources.length === 1 && message.sources[0] === 'voice' &&
    message.textToSign?.version === 1 && message.textToSign.origin === 'phone_sender' &&
    message.textToSign.status === 'ready' && message.textToSign.segments.length > 0;
}

export type PlaybackBaseline = { conversationId: string | null; seen: Set<string> };

export function observeSignSnapshot(
  baseline: PlaybackBaseline, conversationId: string | null, messages: Message[], continuous: boolean,
) {
  // A blank paired conversation may acquire its ID when its first phone message is saved.
  const same = baseline.conversationId === conversationId || baseline.conversationId === null;
  const seen = same ? baseline.seen : new Set<string>();
  const arrivals = messages.filter(message => {
    if (message.conversationId !== conversationId || seen.has(message.id)) return false;
    seen.add(message.id);
    return same && continuous && canReplaySign(message);
  });
  return { baseline: { conversationId, seen }, arrivals };
}

export function appendSignQueue(queue: Message[], arrivals: Message[]) {
  const next = [...queue];
  for (const message of arrivals) {
    if (next.length >= SIGN_QUEUE_LIMIT) break;
    if (!next.some(entry => entry.id === message.id && entry.conversationId === message.conversationId)) next.push(message);
  }
  return next;
}
