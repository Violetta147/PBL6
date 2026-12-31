import type { SignGloss } from '../contracts';
import lexicon from '../lib/glossLexicon07b.json';
import { MIN_GLOSSES_FOR_TRANSLATION, VIT5_DRAFT_MODEL, type DraftWarning, type NeuralDraft } from '../lib/signTranslation';

const entries: Readonly<Record<number, { label: string; role?: string }>> = lexicon;
const normalize = (text: string) => text.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ');
const times = new Set(Object.values(entries).filter(entry => entry.role === 'time').map(entry => normalize(entry.label)));
const alternation = [...times].sort((a, b) => b.length - a.length).join('|');
const timePattern = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${alternation})(?![\\p{L}\\p{M}\\p{N}])`, 'gu');
const negation: Readonly<Record<string, RegExp>> = {
  'không nên': /không nên|đừng|không được|chớ/u,
  'không cho': /không cho|không được|cấm/u,
  'không cần': /không cần|không nhất thiết|không phải|chẳng cần/u,
  'không quen': /không quen|chưa quen|không có thói quen/u,
  'không nghe lời': /không nghe lời|chẳng nghe lời|không vâng lời/u,
};

function counts(words: Iterable<string>): Map<string, number> {
  const result = new Map<string, number>();
  for (const word of words) result.set(word, (result.get(word) ?? 0) + 1);
  return result;
}

export function draftWarnings(ids: readonly number[], text: string): DraftWarning[] {
  const labels = ids.map(id => normalize(entries[id].label));
  const draft = normalize(text);
  const signed = counts(labels.filter(label => times.has(label)));
  const generated = counts(Array.from(draft.matchAll(timePattern), match => match[0]));
  const warnings: DraftWarning[] = [];
  if ([...signed].some(([word, n]) => n > (generated.get(word) ?? 0))) warnings.push('signed-time');
  if ([...generated].some(([word, n]) => n > (signed.get(word) ?? 0))) warnings.push('extra-time');
  if (labels.some(label => negation[label] && !negation[label].test(draft))) warnings.push('signed-negation');
  return warnings;
}

export function validGlossIds(value: unknown): value is number[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 100
    && value.every(id => Number.isInteger(id) && id >= 0 && id < 400);
}

function laptopWorkerUrl(path: 'correct' | 'draft'): string | undefined {
  const port = process.env.PBL6_TRANSLATION_PORT?.trim();
  if (port && /^\d{1,5}$/.test(port) && Number(port) > 0 && Number(port) <= 65535) {
    return `http://127.0.0.1:${Number(port)}/${path}`;
  }
}

export async function correctClosedTurn(glosses: SignGloss[], summaries: unknown): Promise<SignGloss[]> {
  if (!Array.isArray(glosses) || glosses.length < 2 || !Array.isArray(summaries) ||
      summaries.length !== glosses.length || !summaries.every(Boolean)) return glosses;
  const url = laptopWorkerUrl('correct');
  if (!url) return glosses;
  try {
    const ids = glosses.map(g => g.labelId);
    if (!validGlossIds(ids)) return glosses;
    const segments = glosses.map((g, i) => ({
      ids: g.top3.map(c => c.label_id), scores: g.top3.map(c => c.score), c1_lexical_v1: summaries[i],
    }));
    const response = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, segments }), signal: AbortSignal.timeout(300),
      redirect: 'error', cache: 'no-store',
    });
    if (!response.ok) return glosses;
    const corrected: unknown = (await response.json()).ids;
    if (!validGlossIds(corrected) || corrected.length !== ids.length ||
        corrected.some((id, i) => !segments[i].ids.includes(id))) return glosses;
    return glosses.map((item, i) => {
      const choice = item.top3.find(c => c.label_id === corrected[i]);
      return choice && choice.label_id !== item.labelId && item.status !== 'confirmed'
        ? { ...item, label: choice.label, labelId: choice.label_id }
        : item;
    });
  } catch { return glosses; }
}

export async function requestNeuralDraft(ids: readonly number[], signal: AbortSignal): Promise<NeuralDraft> {
  if (process.env.PBL6_VIT5 === '0') return { status: 'disabled' };
  if (ids.length < MIN_GLOSSES_FOR_TRANSLATION) return { status: 'skipped' };
  const port = process.env.PBL6_TRANSLATION_PORT?.trim();
  if (!port) return { status: 'disabled' };
  const url = laptopWorkerUrl('draft');
  if (!url) return { status: 'unavailable' };
  try {
    const response = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }), signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
      redirect: 'error', cache: 'no-store',
    });
    if (!response.ok) return { status: 'unavailable' };
    const result = await response.json();
    if (result?.model !== VIT5_DRAFT_MODEL) return { status: 'unavailable' };
    if (result.status === 'abstain') return { status: 'abstain' };
    if (result.status === 'translated' && typeof result.text === 'string') {
      const text = result.text.trim();
      if (normalize(text) === 'abstain') return { status: 'abstain' };
      if (text && text.length <= 2000) return { status: 'translated', text, warnings: draftWarnings(ids, text) };
    }
  } catch { /* A stopped, busy, or unreachable worker leaves the local draft available. */ }
  return { status: 'unavailable' };
}
