import lexiconData from './glossLexicon07b.json';

type Lexeme = {
  label: string;
  text: string;
  pos: 'noun' | 'pronoun' | 'verb' | 'adjective' | 'adverb' | 'unknown';
  role?: 'person' | 'time' | 'place' | 'action' | 'objectAction' | 'motion'
    | 'modal' | 'negativeModal' | 'fixedNegative' | 'personQuality' | 'thingQuality' | 'ambiguous';
  signedClassifier?: string;
};

// The checkpoint's class IDs are the dictionary keys. Tests verify exact label parity.
const lexicon = lexiconData as Readonly<Record<number, Lexeme | undefined>>;

type TranslationRule = 'front-time' | 'move-negative-modal';
export type GlossTranslation =
  | { status: 'translated' | 'literal'; text: string; appliedRules: readonly TranslationRule[] }
  | { status: 'invalid'; text: ''; appliedRules: readonly []; invalidPositions: readonly number[] };

function surface(entries: readonly Lexeme[]): string {
  const text = entries.map(entry => entry.text).join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function matchesAction(entries: readonly Lexeme[]): boolean {
  const [verb, object] = entries;
  if (!verb || entries.length > 2) return false;
  if (verb.role === 'action') return entries.length === 1;
  if (verb.role === 'motion') return !object || object.role === 'place';
  return verb.role === 'objectAction' && (!object || (
    (object.pos === 'noun' || object.pos === 'pronoun') && object.role !== 'time'
  ));
}

function readClause(entries: readonly Lexeme[], appliedRules: TranslationRule[]): readonly Lexeme[] | undefined {
  const [subject, ...predicate] = entries;
  if (!subject || predicate.length === 0) return;
  const first = predicate[0];
  if (predicate.length === 1 && first.pos === 'adjective') {
    const personQuality = subject.role === 'person' && first.role === 'personQuality';
    const thingQuality = subject.pos === 'noun' && !subject.role && first.role === 'thingQuality';
    if (personQuality || thingQuality) return entries;
  }
  if (subject.role !== 'person') return;

  if (first.role === 'modal' || first.role === 'negativeModal') {
    if (matchesAction(predicate.slice(1))) return entries;
    return;
  }
  const last = predicate[predicate.length - 1];
  if (last.role === 'negativeModal') {
    const action = predicate.slice(0, -1);
    if (!matchesAction(action)) return;
    appliedRules.push('move-negative-modal');
    return [subject, last, ...action];
  }
  if (matchesAction(predicate)) return entries;
}

/** Realize a single turn of finalized 07b class IDs as an editable Vietnamese draft. */
export function translateGlosses(ids: readonly number[]): GlossTranslation {
  const entries: Lexeme[] = [];
  const invalidPositions: number[] = [];
  for (const [position, id] of ids.entries()) {
    const entry = Number.isInteger(id) ? lexicon[id] : undefined;
    if (entry) entries.push(entry);
    else invalidPositions.push(position);
  }
  if (invalidPositions.length) {
    return { status: 'invalid', text: '', appliedRules: [], invalidPositions };
  }

  const appliedRules: TranslationRule[] = [];
  const timeIndex = entries.findIndex(entry => entry.role === 'time');
  const time = entries[timeIndex];
  let body = entries;
  if (timeIndex === 0) body = entries.slice(1);
  else if (timeIndex > 0 && timeIndex === entries.length - 1) body = entries.slice(0, -1);

  // A time expression must be unique and outside the clause before any rewrite.
  if (!body.some(entry => entry.role === 'time')) {
    const clause = readClause(body, appliedRules);
    if (clause) {
      if (time && timeIndex > 0) appliedRules.push('front-time');
      const sequence = time ? [time, ...clause] : clause;
      return { status: 'translated', text: surface(sequence) + '.', appliedRules };
    }
  }
  return { status: 'literal', text: surface(entries), appliedRules: [] };
}
