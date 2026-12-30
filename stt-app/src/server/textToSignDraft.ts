import { randomUUID } from 'node:crypto';
import type { Decision, Plan } from '../lib/textToSign';
import { policyVersion } from '../lib/textToSign';
import { AppError } from './errors';
import { planForKiosk, textToSignEnabled } from './textToSign';

type Draft = {
  ticket: string; text: string; conversationId: string | null; decisions: Decision[];
  acceptLong: boolean; plan: Plan; version: string; expires: number;
};
export type SignDraftState = {
  draft?: Draft;
  attemptWindow?: { start: number; requests: number };
};

const stale = () => new AppError('text_to_sign_stale', 'Nội dung hoặc kho video đã thay đổi. Hãy kiểm tra lại bản nháp.', 409);
export const requestIdValid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9-]{16,64}$/i.test(value);

export async function preflightSignDraft(state: SignDraftState, conversationId: string | null, input: Record<string, unknown>) {
  if (!textToSignEnabled()) throw stale();
  const { text, choice, ticket } = input;
  if (typeof text !== 'string' || !text.trim() || text.length > 4000) throw new AppError('invalid', 'Nội dung không hợp lệ.');
  const now = Date.now();
  if (!state.attemptWindow || now - state.attemptWindow.start > 10000) state.attemptWindow = { requests: 0, start: now };
  if (++state.attemptWindow.requests > 24) throw new AppError('rate', 'Hãy đợi vài giây rồi thử lại.', 429);

  const previous = state.draft;
  let decisions: Decision[] = [];
  let acceptLong = false;
  if (choice !== undefined) {
    if (!previous || previous.ticket !== ticket || previous.text !== text || previous.expires < now ||
        previous.conversationId !== conversationId) throw stale();
    const { plan, version } = await planForKiosk(text, previous.decisions, previous.acceptLong);
    if (version !== previous.version) throw stale();
    const selected = choice as Decision | null;
    if (!selected || !plan.issues.some(issue => issue.start === selected.start && issue.end === selected.end &&
        issue.options?.some(option => option.value === selected.value))) {
      throw new AppError('invalid_choice', 'Lựa chọn không có trong bản nháp.');
    }
    acceptLong = previous.acceptLong || selected.value === 'long';
    decisions = selected.value === 'long' ? previous.decisions : [...previous.decisions, selected];
  }
  const result = await planForKiosk(text, decisions, acceptLong);
  state.draft = { ticket: randomUUID(), text, conversationId, decisions, acceptLong,
    ...result, expires: Date.now() + 120000 };
  return { ...result.plan, ticket: state.draft.ticket };
}

export async function confirmSignDraft(state: SignDraftState, conversationId: string | null, input: Record<string, unknown>) {
  const draft = state.draft;
  if (!textToSignEnabled() || !draft || draft.ticket !== input.ticket || draft.text !== input.text ||
    draft.conversationId !== conversationId || draft.expires < Date.now()) throw stale();
  const { plan, version } = await planForKiosk(draft.text, draft.decisions, draft.acceptLong);
  if (version !== draft.version) throw stale();
  const origin = 'phone_sender' as const;
  if (input.mode === 'text_only') return { version: 1 as const, origin, status: 'text_only' as const };
  if (input.mode !== 'ready' || plan.status !== 'ready') throw stale();
  return { version: 1 as const, origin, status: 'ready' as const, mode: plan.mode,
    policyVersion, catalogVersion: version, segments: plan.segments };
}
