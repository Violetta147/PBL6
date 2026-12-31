import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import cases from './fixtures/text-to-sign-v2.json';
import { planTextToSign, type Decision } from '../src/lib/textToSign';
import { spellWord } from '../src/lib/fingerspell';
import { appendSignQueue, observeSignSnapshot } from '../src/lib/signPlaybackQueue';
import { GET, POST as checkPlaylist } from '../app/api/text-to-sign/route';
import { POST as companion } from '../app/api/companion/route';
import type { Message } from '../src/contracts';

type Example = {
  text: string; preflight?: string; ids?: number[]; choice?: number[]; senderChoice?: number; preflightText?: string;
  missing?: string[]; spell?: string[][]; segments?: {id?: number; spell?: string[][]}[];
};
const policy = { names: ['khoa', 'hà nội', 'đà nẵng'], spelling: true };

for (const [index, raw] of cases.cases.entries()) {
  const example: Example = raw;
  if (!example.preflight) continue;
  test('V2 · ' + (index + 1) + ' · ' + example.text, () => {
    const decisions: Decision[] = example.senderChoice !== undefined && !example.preflightText
      ? [{ start: 0, end: example.text.length, value: 'vsl07b:' + example.senderChoice }] : [];
    const plan = planTextToSign(example.text, policy, decisions);
    const keys = plan.segments.flatMap(s => s.keys);
    // Missing files and sender consent are exercised in the server and browser tests.
    if (example.missing) {
      assert.equal(plan.status, 'ready');
      assert(example.missing.every(key => keys.includes(key)));
      return;
    }
    assert.equal(plan.status, example.preflight, JSON.stringify(plan));
    if (example.ids) assert.deepEqual(keys, example.ids.map(id => 'vsl07b:' + id));
    if (example.choice) assert.deepEqual(plan.issues[0].options?.map(c => c.value), example.choice.map(id => 'vsl07b:' + id));
    if (example.spell || example.segments) {
      const expected = (example.segments ?? [{ spell: example.spell }]).flatMap(s => s.id !== undefined ? ['vsl07b:' + s.id] :
        s.spell!.map(chars => spellWord(chars.filter(c => c === c.toUpperCase()).join(''))!.concat(
          chars.filter(c => c !== c.toUpperCase()).map(tone => 'tone:' + tone))).flat());
      assert.deepEqual(keys, expected);
    }
  });
}

test('reviewed complete sentence wins and punctuation, digits and UTF-16 spans stay intact', () => {
  const text = ' Có cần giúp đỡ không? ';
  const plan = planTextToSign(text, { sentences: { 'có cần giúp đỡ không?': 'phrase:help' } });
  assert.deepEqual(plan.segments[0].keys, ['phrase:help']);
  assert.equal(text.slice(plan.segments[0].start, plan.segments[0].end), text);
  assert.equal(planTextToSign('Cần 5 lít').status, 'unavailable');
  assert.equal(planTextToSign('Chưa cần').status, 'unavailable');
  assert.equal(planTextToSign('Hà Nội', { names: ['hà nội'] }).status, 'unavailable');
  assert.equal(spellWord('Zola'), null);
  assert.deepEqual(spellWord('ĐĂÔ'), ['abc:dd', 'abc:aw', 'abc:oo']);
  const nfd = '  Su\u031b\u0303a  ';
  const result = planTextToSign(nfd);
  assert.equal(nfd.slice(result.segments[0].start, result.segments[0].end), nfd.trim());
});

test('reviewed context, aliases and long sender confirmation', () => {
  assert.deepEqual(planTextToSign('Em đẹp', { context: [{ surface: 'đẹp', before: 'em', key: 'vsl07b:389' }] })
    .segments.flatMap(s => s.keys), ['vsl07b:107', 'vsl07b:389']);
  assert.equal(planTextToSign('sữa chua', { protectedPhrases: ['sữa chua'] }).status, 'unavailable');
  const long = 'Sữa '.repeat(13).trimEnd();
  assert.equal(planTextToSign(long).issues[0].options?.[0]?.value, 'long');
  assert.equal(planTextToSign(long, {}, [], true).status, 'ready');
  assert.equal(planTextToSign('Sữa '.repeat(81)).status, 'unavailable');
});

function message(id: string, sources: Message['sources'] = ['voice']): Message {
  return { id, sources, conversationId: 'c', text: 'Sữa', createdAt: '', textToSign: {
    origin: 'phone_sender', status: 'ready', version: 1, mode: 'vocabulary', catalogVersion: 'fixture', policyVersion: 1,
    segments: [{ kind: 'gloss', start: 0, end: 3, keys: ['vsl07b:285'], label: 'Sữa' }],
  }};
}
test('live receiver ignores history, reconnect, unchanged IDs, mixed sources and switched conversations', () => {
  const m1 = message('m1'), m2 = message('m2'), m3 = message('m3'), m4 = message('m4'), m5 = message('m5', ['voice', 'sign']);
  let observed = observeSignSnapshot({ conversationId: null, seen: new Set() }, 'c', [m1], false);
  assert.equal(observed.arrivals.length, 0);
  observed = observeSignSnapshot(observed.baseline, 'c', [m1, m2], true);
  assert.deepEqual(observed.arrivals, [m2]);
  observed = observeSignSnapshot(observed.baseline, 'c', [m1, m2, m3], false);
  assert.equal(observed.arrivals.length, 0);
  observed = observeSignSnapshot(observed.baseline, 'c', [m1, m2, m3, m4, m5], true);
  assert.deepEqual(observed.arrivals, [m4]);
  assert.deepEqual(appendSignQueue([m2], [m4, m2]), [m2,m4]);
  assert.equal(appendSignQueue([], Array.from({ length: 20 }, (_, i) => message(String(i)))).length, 12);
  assert.deepEqual(observeSignSnapshot(observed.baseline, 'new', [{ ...m1, conversationId: 'new' }], true).arrivals, []);
});

let folder: string;
const host = 'http://127.0.0.1:3111';
const paths = [11, 35, 36, 107, 169, 348, 285];
async function restoreClips() {
  await Promise.all(paths.map(id => writeFile(join(folder, id + '.mp4'), Buffer.from([0, 1, 2, 3]))));
}
before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'pbl6-sign-'));
  process.env.PBL6_VSL400_DIR = folder;
  process.env.PBL6_TEXT_TO_SIGN_DIR = folder;
  process.env.PBL6_STT_DATA_DIR = folder;
  process.env.PBL6_STT_CONFIG_DIR = folder;
  process.env.PBL6_TEXT_TO_SIGN = '1';
  await writeFile(join(folder, 'sources.json'), JSON.stringify(Object.fromEntries(paths.map(id => [id, String(id).padStart(6, '0')]))));
  await restoreClips();
});
after(() => rm(folder, { recursive: true, force: true }));

async function send(action: string, data: unknown, token = '') {
  return companion(new Request(host + '/api/companion?action=' + action, {
    method: 'POST', headers: { origin: host, host: '127.0.0.1:3111', 'x-pair-token': token },
    body: JSON.stringify(data),
  }));
}
async function pair() {
  const invite = await (await send('invite', { conversationId: null })).json();
  const phone = await (await send('pair', { code: invite.code })).json();
  return { phone: phone.token as string, kiosk: invite.token as string };
}
test('sender preflight only stages drafts, exact text and candidate required, retry is idempotent', async () => {
  const { phone, kiosk } = await pair();
  assert.equal((await send('sign-preflight', { text: 'cao' }, kiosk)).status, 403);
  const pre = await (await send('sign-preflight', { text: 'cao' }, phone)).json();
  assert.equal(pre.status, 'needs_resolution');
  assert.equal((await (await send('sync', {}, kiosk)).json()).revision, 0);
  const body = { text: 'cao', ticket: pre.ticket, choice: { start: 0, end: 3, value: 'vsl07b:285' } };
  assert.equal((await send('sign-preflight', body, phone)).status, 400);
  body.choice.value = 'vsl07b:36';
  assert.equal((await send('sign-preflight', { ...body, text: 'Cao' }, phone)).status, 409);
  const ready = await (await send('sign-preflight', body, phone)).json();
  assert.equal(ready.status, 'ready');
  const commit = { text: 'cao', ticket: ready.ticket, requestId: 'request-000000001', mode: 'ready' };
  assert.equal((await send('send', { ...commit, text: 'đẹp' }, phone)).status, 409);
  assert.equal((await send('send', commit, phone)).status, 200);
  assert.equal((await send('send', commit, phone)).status, 200);
  const received = await (await send('sync', {}, kiosk)).json();
  assert.equal(received.messages.length, 1);
  assert.deepEqual(received.messages[0].textToSign.segments[0].keys, ['vsl07b:36']);
  assert.equal((await (await send('sync', {}, phone)).json()).messages[0].textToSign, undefined);
});
test('missing file after preflight rejects send, absence/denied paths cannot enter the queue and legacy still works', async () => {
  const { phone, kiosk } = await pair();
  const body = { text: 'Em muốn uống sữa.' };
  const pre = await (await send('sign-preflight', body, phone)).json();
  assert.equal(pre.status, 'ready');
  await rm(join(folder, '285.mp4'));
  const commit = { ...body, ticket: pre.ticket, requestId: 'request-000000002', mode: 'ready' };
  assert.equal((await send('send', commit, phone)).status, 409);
  const missing = await (await send('sign-preflight', body, phone)).json();
  assert.equal(missing.status, 'unavailable');
  assert.equal((await send('send', { ...commit, ticket: missing.ticket }, phone)).status, 409);
  assert.equal((await send('send', { ...commit, ticket: missing.ticket, mode: 'text_only' }, phone)).status, 200);
  process.env.PBL6_TEXT_TO_SIGN = '0';
  try {
    assert.equal((await send('send', { text: 'Sữa' }, phone)).status, 200);
    const data = await (await send('sync', {}, kiosk)).json();
    assert.equal(data.messages[0].textToSign.status, 'text_only');
    assert.equal(data.messages[1].textToSign, undefined);
    assert.equal(data.textToSign, undefined);
  } finally {
    process.env.PBL6_TEXT_TO_SIGN = '1';
    await restoreClips();
  }
});
test('a known gloss and an unknown word send together unless an approved spelling clip is missing', async () => {
  const { phone, kiosk } = await pair();
  const clip = { approved: true, source: 'Fixture', permissions: 'Synthetic', reviewer: 'Test', date: '2026-12-31' };
  const letterKeys = ['abc:dd', 'abc:aa', 'abc:u', 'tone:nang'];
  const extraClips = Object.fromEntries(letterKeys.map(key => [key, clip]));
  await writeFile(join(folder, 'catalog.json'), JSON.stringify({
    version: 1, spelling: { approved: true, reviewer: 'Test' }, clips: extraClips,
  }));
  const toneFile = join(folder, 'tone_nang.mp4');
  try {
    for (const key of letterKeys.slice(0, -1)) {
      await writeFile(join(folder, key.replace(':', '_') + '.mp4'), Buffer.from([1]));
    }
    const body = { text: 'Em uống sữa đậu.' };
    const missing = await (await send('sign-preflight', body, phone)).json();
    assert.equal(missing.status, 'unavailable');
    assert.deepEqual(missing.segments, []);
    assert.equal(missing.issues[0].surface, 'đậu');
    assert.match(missing.issues[0].reason, /Thiếu video/);
    const commit = { ...body, ticket: missing.ticket, requestId: 'request-000000003', mode: 'ready' };
    assert.equal((await send('send', commit, phone)).status, 409);

    await writeFile(toneFile, Buffer.from([1]));
    const ready = await (await send('sign-preflight', body, phone)).json();
    assert.equal(ready.status, 'ready');
    assert.equal(ready.mode, 'fingerspelling');
    assert.deepEqual(ready.issues, []);
    assert.deepEqual(ready.segments.map((segment: { keys: string[] }) => segment.keys),
      [['vsl07b:107'], ['vsl07b:348'], ['vsl07b:285'], letterKeys]);
    assert.equal((await send('send', { ...commit, ticket: ready.ticket }, phone)).status, 200);
    const received = await (await send('sync', {}, kiosk)).json();
    assert.equal(received.messages.length, 1);
    assert.deepEqual(received.messages[0].textToSign.segments, ready.segments);
  } finally {
    await rm(join(folder, 'catalog.json'), { force: true });
    for (const key of letterKeys) await rm(join(folder, key.replace(':', '_') + '.mp4'), { force: true });
  }
});
test('Kiosk media checking and serving accept only local manifest entries', async () => {
  const req = (keys: string[], headers: Record<string,string> = {}) => new Request(host + '/api/text-to-sign', {
    method: 'POST', body: JSON.stringify(keys), headers: { 'sec-fetch-site': 'same-origin', ...headers },
  });
  assert.equal((await checkPlaylist(req(['vsl07b:285']))).status, 204);
  for (const key of ['vsl07b:400', 'vsl07b:-1', '..\\x', 'abc:z']) {
    assert.equal((await checkPlaylist(req([key]))).status, 404);
  }
  assert.equal((await checkPlaylist(req(['vsl07b:285'], { forwarded: 'for=127.0.0.1' }))).status, 404);
  assert.equal((await checkPlaylist(req(['vsl07b:285'], { 'sec-fetch-site': 'cross-site' }))).status, 404);
  await writeFile(join(folder,'abc_k.mp4'), Buffer.from([1]));
  await writeFile(join(folder,'catalog.json'), JSON.stringify({ version: 1, clips: {
    'abc:k': { approved: true, source: 'Fixture', permissions: 'Synthetic', reviewer: 'Test', date: '2026-12-31' },
  }}));
  const get = (key: string) => GET(new Request(host + '/api/text-to-sign?key=' + key, { headers: { 'sec-fetch-site':'same-origin' } }));
  assert.equal((await get('abc:k')).status, 200);
  assert.equal((await get('abc:k.mp4')).status, 404);
  await writeFile(join(folder,'abc_k.mp4'), Buffer.alloc(0));
  assert.equal((await get('abc:k')).status, 404);
});
