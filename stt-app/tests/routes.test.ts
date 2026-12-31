import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  getConversationsHandler,
  postConversationHandler,
  getConversationHandler,
  patchConversationHandler,
  deleteConversationHandler,
  postMessageHandler,
  postBatchDeleteHandler,
  postRecordStartHandler,
  getRecordStatusHandler,
  postRecordStopHandler,
  postRecordCancelHandler,
  getMicrophonesHandler,
  getSettings,
  getOskHandler,
  postOskHandler,
} from '../src/server/handlers';
import { updateSettings } from '../src/server/settings';

const origin = 'http://127.0.0.1:3100';
let configDir: string;
let dataDir: string;
const prevConfig = process.env.PBL6_STT_CONFIG_DIR;
const prevData = process.env.PBL6_STT_DATA_DIR;

beforeEach(async () => {
  configDir = await mkdtemp(join(tmpdir(), 'pbl6-route-config-'));
  dataDir = await mkdtemp(join(tmpdir(), 'pbl6-route-data-'));
  process.env.PBL6_STT_CONFIG_DIR = configDir;
  process.env.PBL6_STT_DATA_DIR = dataDir;
  await updateSettings({ apiKey: 'FAKE_KEY_FOR_TESTS_123456789' });
});

afterEach(async () => {
  if (prevConfig === undefined) delete process.env.PBL6_STT_CONFIG_DIR; else process.env.PBL6_STT_CONFIG_DIR = prevConfig;
  if (prevData === undefined) delete process.env.PBL6_STT_DATA_DIR; else process.env.PBL6_STT_DATA_DIR = prevData;
  await rm(configDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

function req(path: string, init: RequestInit = {}) {
  return new Request(origin + path, {
    ...init,
    headers: {
      Origin: origin,
      Host: '127.0.0.1:3100',
      ...init.headers,
    },
  });
}

test('Conversation history saves gloss status and Top 3 on both message routes', async () => {
  const signGlosses = [{
    segmentId: '1', utteranceId: '0', label: 'Cái bàn', labelId: 1, originalLabel: 'Cái bàn',
    status: 'unconfirmed',
    top3: [
      { label: 'Cái bàn', label_id: 1, score: 0.43 },
      { label: 'Cái ghế', label_id: 2, score: 0.30 },
      { label: 'Cái tủ', label_id: 3, score: 0.10 },
    ],
  }];
  const input = { text: 'Cái bàn', sources: ['sign'], signGlosses };
  const created = await postConversationHandler(req('/api/conversations', {
    method: 'POST', body: JSON.stringify(input),
  }));
  assert.equal(created.status, 201);
  const { conversation } = await created.json();
  const context = { params: Promise.resolve({ id: conversation.id }) };
  const path = `/api/conversations/${conversation.id}`;
  const appended = await postMessageHandler(req(`${path}/messages`, {
    method: 'POST', body: JSON.stringify(input),
  }), context);
  assert.equal(appended.status, 201);
  const history = await getConversationHandler(req(path), context);
  const { messages } = await history.json();
  assert.equal(messages.length, 2);
  for (const message of messages) {
    assert.equal(message.text, 'Cái bàn');
    assert.deepEqual(message.signGlosses, signGlosses);
  }
});

test('Conversations API: create, list, get, patch, message, batch-delete, delete', async () => {
  // 1. Create conversation with first message
  const createRes = await postConversationHandler(
    req('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ text: 'Chào mừng bạn đến với ứng dụng PBL6', sources: ['voice'] }),
    })
  );
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.ok(created.conversation.id);
  assert.equal(created.conversation.title, 'Chào mừng bạn đến với ứng dụng PBL6');
  assert.equal(created.message.text, 'Chào mừng bạn đến với ứng dụng PBL6');
  assert.deepEqual(created.message.sources, ['voice']);

  const convId = created.conversation.id;

  // 2. List conversations
  const listRes = await getConversationsHandler(req('/api/conversations'));
  assert.equal(listRes.status, 200);
  const list = await listRes.json();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, convId);

  // 3. Get single conversation
  const getRes = await getConversationHandler(req(`/api/conversations/${convId}`), {
    params: Promise.resolve({ id: convId }),
  });
  assert.equal(getRes.status, 200);
  const getDetail = await getRes.json();
  assert.equal(getDetail.conversation.id, convId);
  assert.equal(getDetail.messages.length, 1);

  // 4. Append message
  const msgRes = await postMessageHandler(req(`/api/conversations/${convId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ text: 'Tôi muốn hẹn gặp vào sáng mai.', sources: ['keyboard'] }),
  }), {
    params: Promise.resolve({ id: convId }),
  });
  assert.equal(msgRes.status, 201);
  const appended = await msgRes.json();
  assert.equal(appended.conversationId, convId);
  assert.equal(appended.text, 'Tôi muốn hẹn gặp vào sáng mai.');

  // Verify conversation updated
  const getRes2 = await getConversationHandler(req(`/api/conversations/${convId}`), {
    params: Promise.resolve({ id: convId }),
  });
  const detail2 = await getRes2.json();
  assert.equal(detail2.conversation.messageCount, 2);
  assert.equal(detail2.messages.length, 2);

  // 5. Rename conversation
  const patchRes = await patchConversationHandler(req(`/api/conversations/${convId}`, {
    method: 'PATCH',
    body: JSON.stringify({ title: 'Hẹn gặp sáng mai' }),
  }), {
    params: Promise.resolve({ id: convId }),
  });
  assert.equal(patchRes.status, 200);
  const patched = await patchRes.json();
  assert.equal(patched.title, 'Hẹn gặp sáng mai');

  // 6. Delete conversation
  const delRes = await deleteConversationHandler(req(`/api/conversations/${convId}`, {
    method: 'DELETE',
  }), {
    params: Promise.resolve({ id: convId }),
  });
  assert.equal(delRes.status, 200);
  const delData = await delRes.json();
  assert.equal(delData.deleted, true);

  // 7. Verify empty list
  const listRes2 = await getConversationsHandler(req('/api/conversations'));
  assert.equal((await listRes2.json()).length, 0);
});

test('Batch delete API removes selected conversations', async () => {
  const c1 = await (await postConversationHandler(req('/api/conversations', {
    method: 'POST', body: JSON.stringify({ text: 'Conv 1' }),
  }))).json();
  const c2 = await (await postConversationHandler(req('/api/conversations', {
    method: 'POST', body: JSON.stringify({ text: 'Conv 2' }),
  }))).json();
  const c3 = await (await postConversationHandler(req('/api/conversations', {
    method: 'POST', body: JSON.stringify({ text: 'Conv 3' }),
  }))).json();

  const batchRes = await postBatchDeleteHandler(req('/api/conversations/batch-delete', {
    method: 'POST',
    body: JSON.stringify({ ids: [c1.conversation.id, c2.conversation.id] }),
  }));
  assert.equal(batchRes.status, 200);
  const batchData = await batchRes.json();
  assert.equal(batchData.deletedCount, 2);

  const remaining = await (await getConversationsHandler(req('/api/conversations'))).json();
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, c3.conversation.id);
});

test('Recording & Devices API handlers execute cleanly', async () => {
  // 1. Status initially idle
  const statusRes = await getRecordStatusHandler(req('/api/record/status'));
  assert.equal(statusRes.status, 200);
  assert.equal((await statusRes.json()).status, 'idle');

  // 2. Microphones list
  const micRes = await getMicrophonesHandler(req('/api/devices/microphones'));
  assert.equal(micRes.status, 200);
  const micData = await micRes.json();
  assert.ok(Array.isArray(micData.devices));

  // 3. Start record
  const startRes = await postRecordStartHandler(req('/api/record/start', {
    method: 'POST',
    body: JSON.stringify({ maxDurationSeconds: 10 }),
  }));
  assert.equal(startRes.status, 200);
  assert.equal((await startRes.json()).state.status, 'recording');

  // 4. Cancel record
  const cancelRes = await postRecordCancelHandler(req('/api/record/cancel', {
    method: 'POST',
  }));
  assert.equal(cancelRes.status, 200);
  assert.equal((await cancelRes.json()).cancelled, true);

  // Status back to idle
  const statusRes2 = await getRecordStatusHandler(req('/api/record/status'));
  assert.equal((await statusRes2.json()).status, 'idle');
});

test('CSRF protection: routes reject non-local origin on mutations', async () => {
  const badReq = new Request(origin + '/api/conversations', {
    method: 'POST',
    headers: {
      Origin: 'https://evil.attacker.com',
      Host: '127.0.0.1:3100',
    },
    body: JSON.stringify({ text: 'Phishing attack' }),
  });

  const res = await postConversationHandler(badReq);
  assert.equal(res.status, 403);
  const body = await res.json();
  assert.equal(body.error.code, 'origin_denied');
});

test('Record start handles empty body and query supports olderThanDays param', async () => {
  // Start with empty body
  const startRes = await postRecordStartHandler(req('/api/record/start', {
    method: 'POST',
  }));
  assert.equal(startRes.status, 200);
  assert.equal((await startRes.json()).state.status, 'recording');

  await postRecordCancelHandler(req('/api/record/cancel', { method: 'POST' }));

  // Query with olderThanDays
  const listRes = await getConversationsHandler(req('/api/conversations?olderThanDays=30'));
  assert.equal(listRes.status, 200);
  assert.deepEqual(await listRes.json(), []);

  // Batch delete with non-string and empty strings filtered out
  const batchRes = await postBatchDeleteHandler(req('/api/conversations/batch-delete', {
    method: 'POST',
    body: JSON.stringify({ ids: [123, null, '', '   '] }),
  }));
  assert.equal(batchRes.status, 200);
  assert.equal((await batchRes.json()).deletedCount, 0);
});

test('Record stop handler accepts multipart WAV audio payload', async () => {
  const formData = new FormData();
  const wavBytes = new Uint8Array(44 + 320);
  wavBytes.set(new TextEncoder().encode('RIFF'), 0);
  wavBytes.set(new TextEncoder().encode('WAVE'), 8);
  const blob = new Blob([wavBytes], { type: 'audio/wav' });
  formData.append('audio', blob, 'test.wav');

  const stopReq = new Request(origin + '/api/record/stop', {
    method: 'POST',
    headers: {
      Origin: origin,
      Host: '127.0.0.1:3100',
    },
    body: formData,
  });

  const res = await postRecordStopHandler(stopReq);
  // With mock or fake key, verify handler handles request properly (200 or 502 with valid error structure)
  assert.ok(res.status === 200 || res.status === 502);
  const data = await res.json();
  if (res.status === 200) {
    assert.equal(data.success, true);
  } else {
    assert.ok(data.error);
  }
});

test('unpaired LAN clients cannot access history, settings or mutations', async () => {
  const createRes = await postConversationHandler(req('/api/conversations', {
    method: 'POST',
    body: JSON.stringify({ text: 'Xin chào từ Kiosk', sources: ['sign'] }),
  }));
  assert.equal(createRes.status, 201);
  const { conversation } = await createRes.json();

  const lanHost = '192.168.1.50:3100';
  const lanOrigin = `http://${lanHost}`;
  const lanHeaders = { Host: lanHost, Origin: lanOrigin };

  const lanList = await getConversationsHandler(new Request(`${lanOrigin}/api/conversations`, { headers: lanHeaders }));
  assert.equal(lanList.status, 403);

  const lanDetail = await getConversationHandler(
    new Request(`${lanOrigin}/api/conversations/${conversation.id}`, { headers: lanHeaders }),
    { params: Promise.resolve({ id: conversation.id }) }
  );
  assert.equal(lanDetail.status, 403);

  const lanCreateBlocked = await postConversationHandler(new Request(`${lanOrigin}/api/conversations`, {
    method: 'POST',
    headers: lanHeaders,
    body: JSON.stringify({ text: 'Blocked remote mutation', sources: ['keyboard'] }),
  }));
  assert.equal(lanCreateBlocked.status, 403);
  assert.equal((await lanCreateBlocked.json()).error.code, 'local_only');

  const lanSettingsBlocked = await getSettings(new Request(`${lanOrigin}/api/settings`, { headers: lanHeaders }));
  assert.equal(lanSettingsBlocked.status, 403);
  assert.equal((await lanSettingsBlocked.json()).error.code, 'local_only');
});

test('OSK endpoint toggles visibility on loopback and blocks non-local origins', async () => {
  const showRes = await postOskHandler(req('/api/osk', {
    method: 'POST',
    body: JSON.stringify({ visible: true }),
  }));
  assert.equal(showRes.status, 200);
  assert.equal((await showRes.json()).visible, true);

  const getRes = await getOskHandler(req('/api/osk'));
  assert.equal(getRes.status, 200);
  assert.equal((await getRes.json()).visible, true);

  const toggleOffRes = await postOskHandler(req('/api/osk', { method: 'POST' }));
  assert.equal(toggleOffRes.status, 200);
  assert.equal((await toggleOffRes.json()).visible, false);

  const lanOrigin = 'http://192.168.1.50:3100';
  const lanBlocked = await postOskHandler(new Request(`${lanOrigin}/api/osk`, {
    method: 'POST',
    headers: { Host: '192.168.1.50:3100', Origin: lanOrigin },
    body: JSON.stringify({ visible: true }),
  }));
  assert.equal(lanBlocked.status, 403);
  assert.equal((await lanBlocked.json()).error.code, 'local_only');
});

test('only a paired phone can post a voice reply via a private HTTPS proxy', async () => {
  const { POST } = await import('../app/api/companion/route');
  function call(action: string, from: string, payload: object, token = '') {
    return POST(new Request(origin + '/api/companion?action=' + action, {
      method: 'POST',
      headers: { origin: from, host: new URL(from).host, 'x-pair-token': token },
      body: JSON.stringify(payload),
    }));
  }
  const phone = 'https://192.168.1.11';
  const invite = await (await call('invite', origin, {conversationId: null})).json();
  assert.equal((await call('invite', phone, {conversationId:null})).status, 403);
  assert.equal((await call('pair', 'http://192.168.1.11', {code: invite.code})).status, 403);
  const pair = await (await call('pair', phone, {code: invite.code})).json();
  const reply = await call('send', phone, {text:'Chào bạn', sources:['sign']}, pair.token);
  assert.equal(reply.status, 200);
  const sync = await (await call('sync', origin, {}, invite.token)).json();
  assert.deepEqual(sync.messages[0].sources, ['voice']);
  assert.equal(sync.messages[0].text, 'Chào bạn');
  await call('disconnect', origin, {}, invite.token);
  assert.equal((await call('send', phone, {text:'Tin cũ'}, pair.token)).status, 403);
});

test('public companion requires a one-time fragment, restricts scope and expires', async t => {
  const { POST } = await import('../app/api/companion/route');
  const publicOrigin = 'https://join.vohoangminh.site';
  const before = process.env.PBL6_PUBLIC_COMPANION;
  t.after(() => {
    if (before === undefined) delete process.env.PBL6_PUBLIC_COMPANION;
    else process.env.PBL6_PUBLIC_COMPANION = before;
  });
  function call(action: string, body: object = {}, token = '', from = publicOrigin) {
    return POST(req('/api/companion?action=' + action, { method: 'POST', body: JSON.stringify(body),
      headers: { Host: new URL(from).host, Origin: from, 'x-pair-token':token } }));
  }
  const issue = async () => (await call('invite', {conversationId:null}, '', origin)).json();
  delete process.env.PBL6_PUBLIC_COMPANION;
  const lan = await issue();
  assert.equal((await call('pair',{secret:new URL(lan.url).hash.slice(6)})).status,403);
  process.env.PBL6_PUBLIC_COMPANION = '1';
  const invite = await issue();
  const url = new URL(invite.url);
  assert.equal(url.origin,publicOrigin);
  assert.equal(url.search, '');
  assert.match(url.hash,/^#join=[a-zA-Z0-9_-]{43}$/);
  for (const action of ['invite','preferences','save','test','email','sync','send','control','audio'])
    assert.equal((await call(action,{},invite.token)).status,403);
  assert.equal((await call('pair',{code:invite.code})).status,403);
  const redeem = () => call('pair',{secret:url.hash.slice(6)});
  const attempts = await Promise.all([redeem(),redeem()]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,403]);
  const {token} = await attempts.find(r=>r.ok)!.json();
  const glosses = [{ segmentId: 'g', top3: [{label_id: 7}] }];
  for (const running of [false, true]) {
    const live = {connected:true, draining:false, session:'s', running, glosses};
    await call('sync', {live}, invite.token, origin);
    assert.deepEqual((await (await call('sync', {}, token)).json()).live, live);
    assert.equal((await call('control', {session:'s', kind:running ? 'stop' : 'start'}, token)).status, 403);
  }
  const pick = {session:'s', kind:'pick', id:'g', label:7};
  assert.equal((await call('control', pick, token)).status, 403);
  for (const action of ['turn', 'translate']) assert.equal((await call(action, {}, token)).status, 403);
  assert.equal((await (await call('sync', {}, invite.token, origin)).json()).control, undefined);
  const reply = await call('send',{text:'Thử nghiệm',conversationId:'someone-else',sources:['sign']},token);
  const data = await reply.json();
  assert.deepEqual(data.messages[0].sources,['voice']);
  assert.notEqual(data.conversation.id,'someone-else');
  assert.equal((await call('disconnect',{},invite.token,origin)).status,200);
  assert.equal((await call('sync',{},token)).status,403);
  const fresh = await issue();
  let now = fresh.expires - 300000;
  t.mock.method(Date,'now',()=>now);
  for(let i=0;i<9;i++) {
    now += 30000;
    assert.equal((await call('sync',{},fresh.token,origin)).status,200);
  }
  now += 30000;
  assert.equal((await call('pair',{secret:new URL(fresh.url).hash.slice(6)})).status,403);
});

test('email defaults off, only uses saved recipient and invitation and limits resends', async t => {
  const { POST } = await import('../app/api/companion/route');
  const previous = { ...process.env };
  t.after(() => {
    for (const k of ['PBL6_PUBLIC_COMPANION','PBL6_CF_ACCOUNT_ID','PBL6_CF_EMAIL_TOKEN']) {
      if (previous[k] === undefined) delete process.env[k]; else process.env[k]=previous[k];
    }
  });
  const call = (action: string, data: object={}, token='') => POST(req('/api/companion?action='+action,
    {method:'POST',headers:{'x-pair-token':token},body:JSON.stringify(data)}));
  const automatic = () => call('invite',{conversationId:null,automatic:true});
  assert.deepEqual(await (await automatic()).json(),{skipped:true});
  process.env.PBL6_PUBLIC_COMPANION='1';
  process.env.PBL6_CF_ACCOUNT_ID='a'.repeat(32);
  process.env.PBL6_CF_EMAIL_TOKEN='test-only';
  const recipient='demo@example.org';
  const sent: Record<string,string>[]=[];
  t.mock.method(globalThis,'fetch',async (path:string,init:RequestInit) => {
    assert.equal(path,'https://api.cloudflare.com/client/v4/accounts/'+'a'.repeat(32)+'/email/sending/send');
    sent.push(JSON.parse(String(init.body)));
    return Response.json({success:true,result:{queued:[recipient]}});
  });
  assert.equal((await call('save',{enabled:true,recipient:'bad@a.com,evil@a.com'})).status,400);
  const saved=await (await call('save',{enabled:true,recipient})).json();
  assert.equal(saved.ready,true);
  assert.ok(!JSON.stringify(saved).includes('test-only'));
  const invite=await (await automatic()).json();
  assert.equal(invite.email,true);
  assert.equal((await call('email',{recipient:'wrong@example.org'},invite.token)).status,200);
  assert.equal(sent[0].to,recipient);
  assert.ok(sent[0].text.includes(invite.url));
  assert.equal((await call('email',{},invite.token)).status,429);
  assert.equal(sent.length,1);
  await call('save',{enabled:false,recipient});
  assert.deepEqual(await (await automatic()).json(),{skipped:true});
});

test('closed turns persist once, survive delayed ViT5, and sync a single update to the phone', async t => {
  const { POST } = await import('../app/api/companion/route');
  const { VIT5_DRAFT_MODEL } = await import('../src/lib/signTranslation');
  const { getConversationWithMessages, setConversationSharing, readStorage } = await import('../src/server/storage');
  const previous = process.env.PBL6_TRANSLATION_PORT;
  process.env.PBL6_TRANSLATION_PORT = '8770';
  t.after(() => {
    if (previous === undefined) delete process.env.PBL6_TRANSLATION_PORT;
    else process.env.PBL6_TRANSLATION_PORT = previous;
  });
  const call = (action: string, body: object, token = '') => POST(req('/api/companion?action=' + action,
    { method: 'POST', headers: { 'x-pair-token': token }, body: JSON.stringify(body) }));
  const invite = await (await call('invite', { conversationId: null })).json();
  const phone = await (await call('pair', { secret: new URL(invite.url).hash.slice(6) })).json();
  const save = async (utteranceId: string, length = 4) => {
    const glosses = [['Mẹ', 201], ['Cần', 87], ['Uống', 348], ['Cà phê', 69]].slice(0, length).map(([label, labelId], i) => ({
      utteranceId, segmentId: utteranceId + i, label, labelId, originalLabel: label, top3: [], status: 'unconfirmed',
    }));
    const response = await call('turn', { session: 'test', conversationId: null, glosses }, invite.token);
    assert.equal(response.status, 200);
    return (await response.json()).message;
  };
  const translate = (m: { id: string; conversationId: string }) =>
    call('translate', { conversationId: m.conversationId, messageId: m.id });
  const first = await save('1');
  assert.equal(first.signTurn.status, 'pending');
  assert.equal(first.text, 'Mẹ Cần Uống Cà phê');
  assert.equal((await save('1')).id, first.id);
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    return { promise, resolve };
  }
  const started = deferred(), release = deferred();
  const worker = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.deepEqual(JSON.parse(String(init.body)).ids, [201, 87, 348, 69]);
    started.resolve();
    await release.promise;
    return Response.json({ status: 'translated', model: VIT5_DRAFT_MODEL, text: 'Mẹ cần uống cà phê.' });
  });
  const pending = translate(first);
  await started.promise;
  assert.equal((await readStorage()).conversations[0].sharingEnabled, false);
  assert.equal((await readStorage()).sync, undefined);
  await setConversationSharing(first.conversationId, true);
  const second = await save('2', 3);
  assert.deepEqual((await readStorage()).sync?.pending, []);
  assert.equal(second.signTurn.status, 'literal');
  assert.equal(second.conversationId, first.conversationId);
  const before = await (await call('sync', {}, phone.token)).json();
  assert.equal(before.messages[0].signTurn.status, 'pending');
  release.resolve();
  assert.equal((await pending).status, 200);
  await translate(first);
  await translate(second);
  assert.equal(worker.mock.calls.length, 1);
  const after = await (await call('sync', {}, phone.token)).json();
  assert.ok(after.revision > before.revision);
  assert.equal(after.messages[0].text, 'Mẹ cần uống cà phê.');
  assert.equal(after.messages[0].signSentence.confirmedAt, undefined);
  assert.equal(after.messages[1].text, 'Mẹ Cần Uống');
  assert.equal(after.conversation.messageCount, 2);
  assert.deepEqual((await readStorage()).sync?.pending.map(p => p.messageId), [first.id, second.id]);
  await setConversationSharing(first.conversationId, false);
  worker.mock.mockImplementation(async () => Response.json({ status: 'abstain', model: VIT5_DRAFT_MODEL }));
  const third = await save('3');
  await translate(third);
  const stored = await getConversationWithMessages(first.conversationId);
  assert.equal(stored?.messages[2].signTurn?.status, 'abstain');
  assert.equal((await readStorage()).sync?.pending.length, 2);
  assert.equal(stored?.messages[2].signSentence?.model, 'local-gloss-rules');
  await call('disconnect', {}, invite.token);
});

test('#13: retry with same clientRequestId keeps one message; new clientRequestId appends a second', async () => {
  const { POST: postConv } = await import('../app/api/conversations/route');
  const { GET: getConv } = await import('../app/api/conversations/[id]/route');
  const { POST: postReply } = await import('../app/api/conversations/[id]/messages/route');
  const reqId1 = 'retry_' + 'a'.repeat(16);
  const r1 = await postConv(req('/api/conversations', {
    method: 'POST',
    body: JSON.stringify({ text: 'Xin chào', sources: ['keyboard'], clientRequestId: reqId1 }),
  }));
  assert.equal(r1.status, 201);
  const created = await r1.json();

  // Retry with same clientRequestId
  const r1Retry = await postConv(req('/api/conversations', {
    method: 'POST',
    body: JSON.stringify({ text: 'Xin chào', sources: ['keyboard'], clientRequestId: reqId1 }),
  }));
  assert.equal(r1Retry.status, 201);
  assert.equal((await r1Retry.json()).conversation.id, created.conversation.id);

  // Append message with same clientRequestId twice, then intentionally send again with new clientRequestId
  const reqId2 = 'msg_' + 'b'.repeat(16);
  const reqId3 = 'msg_' + 'c'.repeat(16);
  const m1 = await postReply(
    req(`/api/conversations/${created.conversation.id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text: 'Cảm ơn', sources: ['keyboard'], clientRequestId: reqId2 }),
    }),
    { params: Promise.resolve({ id: created.conversation.id }) }
  );
  const m1Retry = await postReply(
    req(`/api/conversations/${created.conversation.id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text: 'Cảm ơn', sources: ['keyboard'], clientRequestId: reqId2 }),
    }),
    { params: Promise.resolve({ id: created.conversation.id }) }
  );
  const m2 = await postReply(
    req(`/api/conversations/${created.conversation.id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text: 'Cảm ơn', sources: ['keyboard'], clientRequestId: reqId3 }),
    }),
    { params: Promise.resolve({ id: created.conversation.id }) }
  );
  assert.equal((await m1.json()).id, (await m1Retry.json()).id);
  assert.notEqual((await m2.json()).id, undefined);

  const detail = await getConv(
    req(`/api/conversations/${created.conversation.id}`),
    { params: Promise.resolve({ id: created.conversation.id }) }
  );
  const detailData = await detail.json();
  assert.equal(detailData.messages.length, 3);
});

test('rules-only kiosk finalizes the turn without requesting a ViT5 draft', async t => {
  const previous = process.env.PBL6_VIT5;
  process.env.PBL6_VIT5 = '0';
  t.after(() => {
    if (previous === undefined) delete process.env.PBL6_VIT5;
    else process.env.PBL6_VIT5 = previous;
  });
  const { saveSignTurn } = await import('../src/server/storage');
  const { requestNeuralDraft } = await import('../src/server/signTranslation');
  const ids = [201, 87, 348, 69];
  const labels = ['Mẹ', 'Cần', 'Uống', 'Cà phê'];
  const { message } = await saveSignTurn(null, 'rules', ids.map((labelId, i) => ({
    labelId, label: labels[i], originalLabel: labels[i], segmentId: String(i),
    utteranceId: '1', top3: [], status: 'unconfirmed',
  })));
  assert.equal(message.signTurn?.status, 'rules');
  assert.equal(message.signSentence?.model, 'local-gloss-rules');
  assert.deepEqual(await requestNeuralDraft(ids, new AbortController().signal), {status:'disabled'});
});
