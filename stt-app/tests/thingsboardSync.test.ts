import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test, type TestContext } from 'node:test';
import {
  getSyncIntervalStatus,
  resetThingsboardTokenCacheForTest,
  setSyncInterval,
} from '../src/server/thingsboardSync';

const deviceId = 'a1552990-f7aa-11f1-95a1-dbe4667af1df';

async function tbFixture(t: TestContext) {
  let shared: Record<string, unknown> = {};
  let client: Record<string, unknown> = {};
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/api/auth/login') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ token: 'tb-jwt-test' }));
      return;
    }
    if (url.pathname.endsWith('/attributes/SHARED_SCOPE') && req.method === 'POST') {
      shared = { ...shared, ...body };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
      return;
    }
    if (url.pathname.endsWith('/values/attributes/SHARED_SCOPE')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(Object.entries(shared).map(([key, value]) => ({ key, value }))));
      return;
    }
    if (url.pathname.endsWith('/values/attributes/CLIENT_SCOPE')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(Object.entries(client).map(([key, value]) => ({ key, value }))));
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const envKeys = ['PBL6_TB_URL', 'PBL6_TB_USERNAME', 'PBL6_TB_PASSWORD', 'PBL6_TB_DEVICE_ID'];
  const prev = envKeys.map(k => process.env[k]);
  process.env.PBL6_TB_URL = `http://127.0.0.1:${port}`;
  process.env.PBL6_TB_USERNAME = 'tenant@example.invalid';
  process.env.PBL6_TB_PASSWORD = 'fixture-password';
  process.env.PBL6_TB_DEVICE_ID = deviceId;
  resetThingsboardTokenCacheForTest();

  t.after(async () => {
    resetThingsboardTokenCacheForTest();
    envKeys.forEach((k, i) => {
      if (prev[i] === undefined) delete process.env[k];
      else process.env[k] = prev[i];
    });
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  return {
    setClient(next: Record<string, unknown>) {
      client = next;
    },
  };
}

test('setSyncInterval stays pending until Pi reports matching change_id and interval', async t => {
  const tb = await tbFixture(t);
  await assert.rejects(() => setSyncInterval(15));
  const pending = await setSyncInterval(120);
  assert.equal(pending.status, 'pending');
  assert.equal(pending.desiredSec, 120);
  assert.ok(pending.desiredChangeId);

  // Stale change_id from earlier request must remain pending.
  tb.setClient({
    sync_interval_applied_sec: 120,
    sync_interval_applied_change_id: 'old-id',
    sync_interval_applied_at: '2026-12-20T18:00:00Z',
  });
  assert.equal((await getSyncIntervalStatus()).status, 'pending');

  // Matching change_id + sec flips to applied.
  tb.setClient({
    sync_interval_applied_sec: 120,
    sync_interval_applied_change_id: pending.desiredChangeId,
    sync_interval_applied_at: '2026-12-20T18:00:05Z',
  });
  const applied = await getSyncIntervalStatus();
  assert.equal(applied.status, 'applied');
  assert.equal(applied.appliedSec, 120);
});
