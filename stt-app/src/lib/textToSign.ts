import lexicon from './glossLexicon07b.json';
import { spellWord } from './fingerspell';

export const PLAYLIST_LIMIT = 80;
export const policyVersion = 1;

export type Mode = 'reviewed_sentence' | 'vocabulary' | 'fingerspelling';
export type Segment = { start: number; end: number; keys: string[]; kind: 'sentence' | 'gloss' | 'spell'; label: string };
export type Issue = {
  start: number; end: number; surface: string; reason: string;
  options?: { value: string; label: string }[];
};
export type Decision = { start: number; end: number; value: string };
export type Plan = { status: 'ready' | 'needs_resolution' | 'unavailable'; mode: Mode; segments: Segment[]; issues: Issue[] };
export type Preflight = Plan & { ticket: string };
export type PlaybackMetadata =
  | { version: 1; origin: 'phone_sender'; status: 'text_only' }
  | { version: 1; origin: 'phone_sender'; status: 'ready'; mode: Mode; segments: Segment[]; policyVersion: number; catalogVersion: string };

type Entry = { key: string; label: string };
export type Policy = {
  sentences?: Record<string, string>;
  aliases?: Record<string, string>;
  names?: string[];
  protectedPhrases?: string[];
  spelling?: boolean;
  context?: { surface: string; before?: string; after?: string; key: string }[];
};

export const normalizeLookup = (text: string) => text.normalize('NFC').toLocaleLowerCase('vi-VN').trim().replace(/\s+/gu, ' ');
const glosses = new Map<string, Entry[]>();
for (const [id, { label, text }] of Object.entries(lexicon)) {
  const word = normalizeLookup(text);
  const entries = glosses.get(word) ?? [];
  entries.push({ key: 'vsl07b:' + id, label });
  glosses.set(word, entries);
}
const labels = new Map(Object.entries(lexicon).map(([id, value]) => ['vsl07b:' + id, value.label]));
export const glossLabel = (key: string) => labels.get(key);

const ambiguousSingleWords = new Set(['năm', 'đá', 'hay', 'gối']);

type Part = { start: number; end: number; surface: string; normalized: string };
type Match = { part: Part; next: number; entries?: Entry[]; knownName?: boolean; protected?: boolean };

export function planTextToSign(text: string, policy: Policy = {}, decisions: Decision[] = [], acceptLong = false): Plan {
  const sentence = normalizeLookup(text);
  const whole = { start: 0, end: text.length, surface: text, normalized: sentence };
  const fail = (part: Part, reason: string): Plan => ({
    status: 'unavailable', mode: 'vocabulary', segments: [],
    issues: [{ start: part.start, end: part.end, surface: part.surface, reason }],
  });
  if (!sentence) return fail(whole, 'Nhập nội dung trước khi gửi.');
  if (Object.hasOwn(policy.sentences ?? {}, sentence)) return {
    status: 'ready', mode: 'reviewed_sentence', issues: [],
    segments: [{ start: 0, end: text.length, kind: 'sentence', keys: [policy.sentences![sentence]], label: text }],
  };

  // Without a reviewed sentence, preserve any markers whose scope can't be represented reliably.
  const bare = sentence.replace(/[.!]+$/u, '').trimEnd();
  if (/[?\p{N}]/u.test(sentence) || /[^\p{L}\p{M}\s.,!]/u.test(sentence) ||
    /(^|[ .,])(?:hơn|kém|bằng|bao nhiêu|tại sao|vì sao|thế nào|được không|phải không|đúng không|à|ư|nhỉ|ai|gì)(?=$|[ .,!])/u.test(sentence) ||
    (bare !== 'không cần' && /(^|[ .,])(?:không|chưa|đừng|chớ|cấm|chẳng)(?=$|[ .,!])/u.test(sentence))) {
    return fail(whole, 'Câu có phủ định, câu hỏi, so sánh, số hoặc ký hiệu chưa được duyệt. Hãy giữ nguyên ý khi diễn đạt lại.');
  }

  const words = [...text.matchAll(/[\p{L}\p{M}]+/gu)].map(m => ({
    start: m.index, end: m.index + m[0].length, surface: m[0], normalized: normalizeLookup(m[0]),
  }));
  if (!words.length) return fail(whole, 'Chưa tìm thấy từ có thể biểu diễn.');
  const names = new Set(policy.names);
  const protectedPhrases = new Set(['sữa chua', ...(policy.protectedPhrases ?? [])]);
  const maxLength = Math.max(1, ...[...glosses.keys(), ...Object.keys(policy.aliases ?? {}), ...names, ...protectedPhrases]
    .map(word => word.split(' ').length));
  type Path = { cost: number[]; match?: Match; ambiguous?: boolean };
  const best: Path[] = [];
  best[words.length] = { cost: [0, 0, 0] };
  const cmp = (a: number[], b: number[]) => a.findIndex((v, i) => v !== b[i]);

  for (let i = words.length - 1; i >= 0; i--) {
    const matches: Match[] = [];
    for (let j = i; j < words.length && j < i + maxLength; j++) {
      if (j > i && !/^\s+$/u.test(text.slice(words[j - 1].end, words[j].start))) break;
      const start = words[i].start, end = words[j].end;
      const part = { start, end, surface: text.slice(start, end), normalized: normalizeLookup(text.slice(start, end)) };
      const alias = Object.hasOwn(policy.aliases ?? {}, part.normalized) ? policy.aliases![part.normalized] : undefined;
      const label = alias && glossLabel(alias);
      const entries = alias && label ? [{ key: alias, label }] : glosses.get(part.normalized);
      const knownName = names.has(part.normalized);
      const guarded = protectedPhrases.has(part.normalized);
      if (entries || knownName || guarded || j === i) {
        matches.push({ part, next: j + 1, entries: knownName ? undefined : entries,
          knownName, protected: guarded && !entries });
      }
    }
    // A reviewed name or protected compound must remain intact even when an individual word has a clip.
    const span = Math.max(i + 1, ...matches.filter(m => m.knownName || m.protected).map(m => m.next));
    for (const match of matches.filter(m => m.next >= span).reverse()) {
      const tail = best[match.next].cost;
      const cost = [tail[0] + (!match.entries && !match.knownName ? match.next - i : 0),
        tail[1] + (match.knownName ? match.next - i : 0), tail[2] + 1];
      const current = best[i];
      const diff = current ? cmp(cost, current.cost) : -1;
      if (!current || (diff !== -1 && cost[diff] < current.cost[diff])) best[i] = { match, cost };
      else if (diff === -1 && match.next !== current.match?.next) current.ambiguous = true;
    }
  }

  const segments: Segment[] = [];
  const issues: Issue[] = [];
  let blocked = false;
  for (let i = 0; i < words.length;) {
    const { part, next, entries, knownName, protected: guarded } = best[i].match!;
    const issue = (reason: string, options?: Issue['options']) =>
      issues.push({ start: part.start, end: part.end, surface: part.surface, reason, options });
    if (best[i].ambiguous) return fail(whole, 'Có nhiều cách tách từ. Hãy diễn đạt rõ hơn.');
    const value = decisions.find(d => d.start === part.start && d.end === part.end)?.value;
    const cues = (policy.context ?? []).filter(c => c.surface === part.normalized &&
      (!c.before || words[i - 1]?.normalized === c.before) && (!c.after || words[next]?.normalized === c.after));
    const contextKey = new Set(cues.map(c => c.key)).size === 1 ? cues[0]?.key : undefined;
    const entry = entries?.find(e => e.key === (value ?? contextKey)) ??
      (entries?.length === 1 && !ambiguousSingleWords.has(part.normalized) ? entries[0] : undefined);
    if (entry) {
      segments.push({ start: part.start, end: part.end, keys: [entry.key], kind: 'gloss', label: entry.label });
    } else if (entries?.length && entries.length > 1) {
      issue('Chọn nghĩa của từ trong câu.', entries.map(e => ({ value: e.key, label: e.label })));
    } else if (knownName || (!entries && !guarded && value === 'spell')) {
      const units = words.slice(i, next);
      const keysByWord = units.map(word => policy.spelling ? spellWord(word.normalized) : null);
      if (keysByWord.some(keys => !keys)) {
        issue('Chưa có quy ước hoặc ký tự phù hợp để đánh vần đầy đủ.');
        blocked = true;
      } else {
        units.forEach((unit, index) => segments.push({
          start: unit.start, end: unit.end, keys: keysByWord[index]!, kind: 'spell', label: unit.surface,
        }));
      }
    } else if (!entries && !guarded) {
      issue('Chưa có ký hiệu phù hợp. Chỉ chọn đánh vần nếu đây là tên hoặc từ thích hợp để đánh vần.',
        [{ value: 'spell', label: 'Xác nhận đánh vần' }]);
    } else {
      issue('Chưa có ký hiệu được duyệt đúng nghĩa cho từ hoặc cụm này.');
      blocked = true;
    }
    i = next;
  }

  const length = segments.reduce((sum, s) => sum + s.keys.length, 0);
  if (length > PLAYLIST_LIMIT) return fail(whole, 'Câu quá dài. Hãy gửi thành các câu ngắn hơn.');
  if (!blocked && !issues.length && length > 12 && !acceptLong) {
    issues.push({ start: 0, end: text.length, surface: text, reason: 'Chuỗi dài. Hãy kiểm tra trước khi gửi hoặc rút gọn.',
      options: [{ value: 'long', label: 'Xác nhận phát toàn bộ chuỗi' }] });
  }
  return { status: blocked ? 'unavailable' : issues.length ? 'needs_resolution' : 'ready',
    mode: segments.some(s => s.kind === 'spell') ? 'fingerspelling' : 'vocabulary',
    segments: blocked ? [] : segments, issues };
}
