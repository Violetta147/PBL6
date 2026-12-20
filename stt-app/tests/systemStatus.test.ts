import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { GET, POST } from '../app/api/system-status/route';

test('system-status GET returns available:false when LED service is unreachable', async () => {
  const prevUrl = process.env.PBL6_SYSTEM_STATUS_URL;
  const prevAdmin = process.env.PBL6_ADMIN_ONLY;
  process.env.PBL6_SYSTEM_STATUS_URL = 'http://127.0.0.1:1';
  delete process.env.PBL6_ADMIN_ONLY;
  try {
    const res = await GET();
    assert.equal(res.status, 200);
    const body = (await res.json()) as { available?: boolean };
    assert.equal(body.available, false);
  } finally {
    if (prevUrl === undefined) delete process.env.PBL6_SYSTEM_STATUS_URL;
    else process.env.PBL6_SYSTEM_STATUS_URL = prevUrl;
    if (prevAdmin === undefined) delete process.env.PBL6_ADMIN_ONLY;
    else process.env.PBL6_ADMIN_ONLY = prevAdmin;
  }
});

test('system-status returns 404 when PBL6_ADMIN_ONLY=1', async () => {
  const prevAdmin = process.env.PBL6_ADMIN_ONLY;
  process.env.PBL6_ADMIN_ONLY = '1';
  try {
    const res = await GET();
    assert.equal(res.status, 404);
  } finally {
    if (prevAdmin === undefined) delete process.env.PBL6_ADMIN_ONLY;
    else process.env.PBL6_ADMIN_ONLY = prevAdmin;
  }
});

test('system-status GET and POST proxy to upstream LED aggregator', async () => {
  let lastPosted: Record<string, unknown> | null = null;
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/api/system-status') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ available: true, state: 'READY', ledColor: 'green', label: 'Sẵn sàng ký' }));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/kiosk-activity') {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        lastPosted = JSON.parse(raw) as Record<string, unknown>;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const prevUrl = process.env.PBL6_SYSTEM_STATUS_URL;
  const prevAdmin = process.env.PBL6_ADMIN_ONLY;
  process.env.PBL6_SYSTEM_STATUS_URL = `http://127.0.0.1:${port}`;
  delete process.env.PBL6_ADMIN_ONLY;

  try {
    const getRes = await GET();
    assert.equal(getRes.status, 200);
    const data = (await getRes.json()) as { available: boolean; state: string; ledColor: string };
    assert.equal(data.available, true);
    assert.equal(data.state, 'READY');
    assert.equal(data.ledColor, 'green');

    const postReq = new Request('http://localhost/api/system-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ translating: true, speaking: false, wsConnected: true }),
    });
    const postRes = await POST(postReq);
    assert.equal(postRes.status, 200);
    assert.deepEqual(await postRes.json(), { ok: true });
    assert.deepEqual(lastPosted, { recording: false, translating: true, speaking: false, wsConnected: true });
  } finally {
    server.close();
    if (prevUrl === undefined) delete process.env.PBL6_SYSTEM_STATUS_URL;
    else process.env.PBL6_SYSTEM_STATUS_URL = prevUrl;
    if (prevAdmin === undefined) delete process.env.PBL6_ADMIN_ONLY;
    else process.env.PBL6_ADMIN_ONLY = prevAdmin;
  }
});
