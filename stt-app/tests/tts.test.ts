import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POST } from '../app/api/tts/route';
import { clearTtsCacheForTest } from '../src/server/tts';

const localHeaders = {
  host: '127.0.0.1:3100',
  origin: 'http://127.0.0.1:3100',
  'content-type': 'application/json',
};

test('POST /api/tts validates origin, admin-only mode, text length, and returns 503 when engine absent', async t => {
  const prevAdmin = process.env.PBL6_ADMIN_ONLY;
  const prevPython = process.env.PBL6_TTS_PYTHON;
  const prevModel = process.env.PBL6_PIPER_MODEL;
  process.env.PBL6_ADMIN_ONLY = '0';
  process.env.PBL6_TTS_PYTHON = '/nonexistent/python';
  process.env.PBL6_PIPER_MODEL = '/nonexistent/model.onnx';
  clearTtsCacheForTest();
  t.after(() => {
    clearTtsCacheForTest();
    if (prevAdmin === undefined) delete process.env.PBL6_ADMIN_ONLY;
    else process.env.PBL6_ADMIN_ONLY = prevAdmin;
    if (prevPython === undefined) delete process.env.PBL6_TTS_PYTHON;
    else process.env.PBL6_TTS_PYTHON = prevPython;
    if (prevModel === undefined) delete process.env.PBL6_PIPER_MODEL;
    else process.env.PBL6_PIPER_MODEL = prevModel;
  });

  const foreign = await POST(new Request('http://127.0.0.1:3100/api/tts', {
    method: 'POST',
    headers: { ...localHeaders, origin: 'https://evil.example' },
    body: JSON.stringify({ text: 'Xin chào' }),
  }));
  assert.equal(foreign.status, 403);

  const empty = await POST(new Request('http://127.0.0.1:3100/api/tts', {
    method: 'POST',
    headers: localHeaders,
    body: JSON.stringify({ text: '   ' }),
  }));
  assert.equal(empty.status, 400);

  const unavailable = await POST(new Request('http://127.0.0.1:3100/api/tts', {
    method: 'POST',
    headers: localHeaders,
    body: JSON.stringify({ text: 'Hôm nay trời đẹp.' }),
  }));
  assert.equal(unavailable.status, 503);

  process.env.PBL6_ADMIN_ONLY = '1';
  const adminBlocked = await POST(new Request('http://127.0.0.1:3100/api/tts', {
    method: 'POST',
    headers: localHeaders,
    body: JSON.stringify({ text: 'Xin chào' }),
  }));
  assert.equal(adminBlocked.status, 404);
});
