import assert from 'node:assert/strict';
import test from 'node:test';
import { POST } from '../app/api/sign-translation/route';
import { VIT5_DRAFT_MODEL } from '../src/lib/signTranslation';
import { draftWarnings } from '../src/server/signTranslation';

test('draft warnings flag swapped calendar glosses and missing negation', () => {
  assert.deepEqual(draftWarnings([322, 152, 378], 'Anh ăn vào tháng sáu.'),
    ['signed-time', 'extra-time', 'signed-negation']);
  assert.deepEqual(draftWarnings([322, 152, 378], 'Thứ sáu, anh đừng ăn.'), []);
});

test('local draft API validates IDs, preserves order, and accepts only the frozen model', async (t) => {
  const previous = process.env.PBL6_TRANSLATION_PORT;
  t.after(() => {
    if (previous === undefined) delete process.env.PBL6_TRANSLATION_PORT;
    else process.env.PBL6_TRANSLATION_PORT = previous;
  });
  const origin = 'http://127.0.0.1:3100';
  const request = (ids: unknown, source = origin) => new Request(origin + '/api/sign-translation', {
    method: 'POST', headers: { origin: source }, body: JSON.stringify({ ids }),
  });
  const ids = [201, 87, 348, 69];
  let reply: unknown = { status: 'translated', model: VIT5_DRAFT_MODEL, text: 'Mẹ cần uống cà phê.' };
  const upstream = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'http://127.0.0.1:8770/draft');
    assert.deepEqual(JSON.parse(String(init.body)), { ids });
    if (reply === null) throw new Error('worker stopped');
    return Response.json(reply);
  });
  delete process.env.PBL6_TRANSLATION_PORT;
  assert.deepEqual(await (await POST(request(ids))).json(), { status: 'disabled' });
  process.env.PBL6_TRANSLATION_PORT = '8770';
  assert.equal((await POST(request([400]))).status, 400);
  for (const short of [ids.slice(0, 1), ids.slice(0, 2), ids.slice(0, 3)]) {
    assert.deepEqual(await (await POST(request(short))).json(), { status: 'skipped' });
  }
  assert.equal((await POST(request(ids, 'http://unrelated.example'))).status, 403);
  assert.equal(upstream.mock.calls.length, 0);
  assert.deepEqual(await (await POST(request(ids))).json(),
    { status: 'translated', text: 'Mẹ cần uống cà phê.', warnings: [] });
  reply = { status: 'abstain', model: VIT5_DRAFT_MODEL };
  assert.deepEqual(await (await POST(request(ids))).json(), { status: 'abstain' });
  reply = { status: 'translated', model: 'wrong-checkpoint', text: 'Mẹ cần uống cà phê.' };
  assert.deepEqual(await (await POST(request(ids))).json(), { status: 'unavailable' });
  reply = null;
  assert.deepEqual(await (await POST(request(ids))).json(), { status: 'unavailable' });
});
