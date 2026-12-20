import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { teamServer } from '../src/server/teamGateway.mjs';

test('Funnel forwards Admin operations with the HTTPS authority and keeps private endpoints blocked', async t => {
  const host = 'example.tail123.ts.net';
  const token = 'a'.repeat(64);
  const seen = [];
  const cookie = '__Host-pbl6_admin=' + token + '; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800';
  const upstream = createServer(async (req,res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push({ url:req.url, headers:req.headers, body:body ? JSON.parse(body) : null });
    res.setHeader('Set-Cookie',cookie);
    res.end('{}');
  });
  upstream.listen(0,'127.0.0.1');
  await once(upstream,'listening');
  const server = teamServer(host,'http://127.0.0.1:' + upstream.address().port);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => { server.close(); upstream.close(); });
  function send(path, data, origin = 'https://' + host) {
    const body = data ? JSON.stringify(data) : '';
    return new Promise((resolve,reject) => {
      const req = request({host:'127.0.0.1', port:server.address().port,path,method:data ? 'POST' : 'GET',
        headers:{host,origin,'content-type':'application/json','content-length':Buffer.byteLength(body),
          cookie:'pbl6_admin=' + 'b'.repeat(64) + '; __Host-pbl6_admin=' + token}}, res => {
        res.resume();
        resolve(res);
      });
      req.on('error',reject);
      req.end(body);
    });
  }
  for (const path of ['/api/conversations','/api/settings','/api/health','/live'])
    assert.equal((await send(path)).statusCode,404);
  assert.equal((await send('/api/admin/conversation-sync',{action:'sync'})).statusCode,403);
  assert.equal((await send('/api/admin',{action:'login'},'https://other.example')).statusCode,403);
  assert.equal((await send('/favicon.ico')).statusCode,200);
  assert.equal(seen.at(-1).headers.cookie,undefined);
  assert.equal((await send('/api/admin/conversation-sync?id=123')).statusCode,200);
  assert.equal(seen.at(-1).url,'/api/admin/conversation-sync?id=123');
  assert.equal((await send('/api/admin/conversation-sync?paginated=1&page=2&q=bus&topic=navigation')).statusCode,200);
  assert.equal(seen.at(-1).url,'/api/admin/conversation-sync?paginated=1&page=2&q=bus&topic=navigation');
  assert.equal((await send('/api/admin/conversation-sync?view=changes&kind=message&source=sign&page=1')).statusCode,200);
  assert.equal(seen.at(-1).url,'/api/admin/conversation-sync?view=changes&kind=message&page=1&source=sign');
  assert.equal((await send('/api/admin?syncConfig=1')).statusCode,200);
  assert.equal(seen.at(-1).url,'/api/admin?syncConfig=1');
  const reset = {action:'resetDatabase',confirmation:'RESET',code:'fixture',password:'fixture-password'};
  const response = await send('/api/admin',reset);
  assert.equal(response.statusCode,200);
  assert.equal(response.headers['set-cookie'][0],cookie);
  assert.deepEqual(seen.at(-1).body,reset);
  assert.equal(seen.at(-1).headers.host,host);
  assert.equal(seen.at(-1).headers.origin,'https://' + host);
  assert.equal(seen.at(-1).headers.cookie,'__Host-pbl6_admin=' + token);
  assert.equal(seen.at(-1).headers['x-pbl6-funnel'],'1');
  assert.equal(seen.at(-1).headers['x-pbl6-team'],undefined);
});
