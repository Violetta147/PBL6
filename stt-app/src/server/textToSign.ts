import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { alphabetKeys } from '../lib/fingerspell';
import { glossLabel, normalizeLookup, planTextToSign, type Decision, type Policy, type Plan } from '../lib/textToSign';
import { requireLocalOrigin } from './http';

const maxClipBytes = 32 * 1024 * 1024;
const extraSentence = /^phrase:[a-z0-9][a-z0-9_-]{0,59}$/;
const defaultDirectory = (name: string) => join(/* turbopackIgnore: true */ process.cwd(), '.local', name);

export function textToSignEnabled() {
  return process.env.PBL6_TEXT_TO_SIGN === '1' && process.env.PBL6_ADMIN_ONLY !== '1';
}

export function localVideoRequest(request: Request) {
  const peer = request.headers.get('x-forwarded-for');
  if (!textToSignEnabled() || request.headers.has('forwarded') ||
      request.headers.has('x-pbl6-funnel') ||
      (peer && !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer)) ||
      request.headers.get('sec-fetch-site') !== 'same-origin') return false;
  try { requireLocalOrigin(request); return true; } catch { return false; }
}

async function loadJson(file: string): Promise<unknown> {
  try {
    const info = await lstat(file);
    if (info.isFile() && info.size <= 128 * 1024) return JSON.parse(await readFile(file, 'utf8'));
  } catch { /* Missing or malformed catalog means no approved entries. */ }
}

type Catalog = { policy: Policy; paths: Map<string, string>; fingerprint: string };
const record = (input: unknown): Record<string, unknown> =>
  input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};

export async function loadCatalog(): Promise<Catalog> {
  const root = process.env.PBL6_VSL400_DIR || defaultDirectory('vsl400');
  const extra = process.env.PBL6_TEXT_TO_SIGN_DIR || defaultDirectory('text-to-sign');
  const sources = record(await loadJson(join(root, 'sources.json')));
  const privateIndex = record(await loadJson(join(extra, 'catalog.json')));
  const paths = new Map<string, string>();
  for (const [id, source] of Object.entries(sources)) {
    const key = 'vsl07b:' + id;
    if (glossLabel(key) && typeof source === 'string' && /^\d{6}$/.test(source)) {
      paths.set(key, join(root, id + '.mp4'));
    }
  }
  const reviewedSpelling = record(privateIndex.spelling);
  const policy: Policy = {
    names: [], sentences: {}, aliases: {}, protectedPhrases: [], context: [],
    spelling: reviewedSpelling.approved === true && typeof reviewedSpelling.reviewer === 'string' &&
      Boolean(reviewedSpelling.reviewer.trim()),
  };
  if (privateIndex.version === 1) {
    for (const [key, value] of Object.entries(record(privateIndex.clips))) {
      const item = record(value);
      if ((!alphabetKeys.has(key) && !extraSentence.test(key)) || item.approved !== true ||
          !['source', 'permissions', 'reviewer', 'date'].every(field => typeof item[field] === 'string' && item[field].trim())) continue;
      paths.set(key, join(extra, key.replace(':', '_') + '.mp4'));
    }
    for (const [surface, value] of Object.entries(record(privateIndex.sentences))) {
      if (typeof value === 'string' && extraSentence.test(value) && paths.has(value)) {
        // defineProperty avoids JS special keys when loading the local manifest.
        Object.defineProperty(policy.sentences, normalizeLookup(surface), { value, enumerable: true });
      }
    }
    for (const [surface, value] of Object.entries(record(privateIndex.aliases))) {
      const alias = record(value);
      if (alias.approved === true && typeof alias.key === 'string' && glossLabel(alias.key)) {
        Object.defineProperty(policy.aliases, normalizeLookup(surface), { value: alias.key, enumerable: true });
      }
    }
    if (Array.isArray(privateIndex.names)) {
      policy.names = privateIndex.names.filter((s): s is string => typeof s === 'string').map(normalizeLookup).filter(Boolean);
    }
    if (Array.isArray(privateIndex.protectedPhrases)) {
      policy.protectedPhrases = privateIndex.protectedPhrases.filter((s): s is string => typeof s === 'string')
        .map(normalizeLookup).filter(Boolean);
    }
    if (Array.isArray(privateIndex.context)) {
      for (const row of privateIndex.context) {
        const rule = record(row);
        const { key, surface, before, after } = rule;
        if (rule.approved !== true || typeof key !== 'string' || !glossLabel(key) || typeof surface !== 'string' ||
          (typeof before !== 'string' && typeof after !== 'string')) continue;
        policy.context!.push({ key, surface: normalizeLookup(surface),
          before: typeof before === 'string' ? normalizeLookup(before) : undefined,
          after: typeof after === 'string' ? normalizeLookup(after) : undefined });
      }
    }
  } else policy.spelling = false;
  const fingerprint = createHash('sha256').update(JSON.stringify([root, extra, sources, privateIndex])).digest('hex');
  return { policy, paths, fingerprint };
}

async function clipInfo(path: string | undefined) {
  if (!path) return null;
  try {
    const info = await lstat(path);
    if (info.isFile() && info.size > 0 && info.size <= maxClipBytes) return [info.size, info.mtimeMs];
  } catch { /* Media can be removed while Kiosk is running. */ }
  return null;
}

export async function planForKiosk(text: string, decisions: Decision[], acceptLong: boolean): Promise<{ plan: Plan; version: string }> {
  const catalog = await loadCatalog();
  const plan = planTextToSign(text, catalog.policy, decisions, acceptLong);
  const keys = [...new Set(plan.segments.flatMap(s => s.keys))];
  const states = await Promise.all(keys.map(async key => [key, await clipInfo(catalog.paths.get(key))] as const));
  const missing = new Set(states.filter(([, info]) => !info).map(([key]) => key));
  if (missing.size) {
    const segments = plan.segments.filter(segment => segment.keys.some(key => missing.has(key)));
    plan.status = 'unavailable';
    for (const { start, end, label } of segments) {
      plan.issues.push({ start, end, surface: text.slice(start, end), reason: 'Thiếu video đã kiểm kê cho “' + label + '”.' });
    }
    plan.segments = [];
  }
  const version = createHash('sha256').update(JSON.stringify([catalog.fingerprint, states])).digest('hex');
  return { plan, version };
}

export async function validatePlaylist(keys: string[]) {
  const { paths } = await loadCatalog();
  const availability = await Promise.all([...new Set(keys)].map(key => clipInfo(paths.get(key))));
  return availability.every(Boolean);
}

export async function clipForKiosk(key: string) {
  const path = (await loadCatalog()).paths.get(key);
  return path && await clipInfo(path) ? path : undefined;
}
