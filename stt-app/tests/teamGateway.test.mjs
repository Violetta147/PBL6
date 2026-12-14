import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { teamServer } from '../src/server/teamGateway.mjs';

test('team entry limits routes, mutations, origins and session cookies', async t => {
  const host = 'example.tail123.ts.net';
  const upstream = createServer((req,res) => {
    assert.equal(req.headers['x-pbl6-team'],'1');
    res.setHeader('Set-Cookie','pbl6_admin=' + 'a'.repeat(64) + '; Path=/');
    res.end('{}');
  });
  upstream.listen(0,'127.0.0.1');
  await once(upstream,'listening');
  const server = teamServer(host,'http://127.0.0.1:' + upstream.address().port);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => { server.close(); upstream.close(); });
  function send(path, action, origin = 'https://' + host) {
    const body = action ? JSON.stringify({ action }) : '';
    return new Promise((resolve,reject) => {
      const req = request({host:'127.0.0.1', port:server.address().port,path,method:action ? 'POST' : 'GET',
        headers:{host,origin,'content-type':'application/json','content-length':Buffer.byteLength(body)}}, res => {
        res.resume();
        resolve(res);
      });
      req.on('error',reject);
      req.end(body);
    });
  }
  for (const path of ['/api/conversations','/api/settings','/api/health','/live'])
    assert.equal((await send(path)).statusCode,404);
  for (const action of ['setup','add','role','ack','invite','cancelInvite','email'])
    assert.equal((await send('/api/admin',action)).statusCode,403);
  for (const action of ['activate','startChange','resendChange','finishChange','reset','forgot'])
    assert.equal((await send('/api/admin',action)).statusCode,200);
  assert.equal((await send('/api/admin','login','https://other.example')).statusCode,403);
  const response = await send('/api/admin','login');
  assert.equal(response.statusCode,200);
  assert.match(response.headers['set-cookie'][0],/^__Host-pbl6_team=.+; Secure; HttpOnly; SameSite=Strict;/);
});
