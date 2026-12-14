import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export function teamServer(host, upstream = 'http://admin:3100') {
  if (!/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(host)) throw Error('Invalid Funnel hostname');
  const origin = 'https://' + host;
  const attempts = [];
  const requests = [];
  function limited(window, max) {
    const now = Date.now();
    while (window.length && window[0] <= now - 60000) window.shift();
    if (window.length >= max) return true;
    window.push(now);
    return false;
  }
  return createServer({requestTimeout: 10000, headersTimeout: 8000}, async (req, res) => {
    const reject = status => {
      res.writeHead(status, {'Content-Type':'application/json'});
      res.end(JSON.stringify({error:{message:status === 429 ? 'Quá nhiều yêu cầu. Thử lại sau một phút.' : 'Truy cập bị từ chối.'}}));
    };
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Strict-Transport-Security','max-age=86400');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'");
    try {
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== origin)) return reject(403);
      if (limited(requests, 2400)) return reject(429);
      const url = new URL(req.url,origin);
      if (url.origin !== origin) return reject(403);
      const path = url.pathname;
      if (path === '/' && req.method === 'GET') {
        res.writeHead(302,{Location:'/admin'});
        return res.end();
      }
      const asset = /^\/_next\/static\/[a-zA-Z0-9_./-]+$/.test(path);
      if (!asset && !['/admin','/api/admin','/api/admin/overview'].includes(path)) return reject(404);
      const headers = {'x-pbl6-team':'1'};
      const cookie = req.headers.cookie?.match(/(?:^|;\s*)__Host-pbl6_team=([a-f0-9]{64})(?:;|$)/);
      if (cookie && !asset) headers.cookie = 'pbl6_admin=' + cookie[1];
      let body;
      if (req.method === 'POST') {
        if (path !== '/api/admin' || req.headers.origin !== origin || req.headers['content-type'] !== 'application/json') return reject(403);
        if (!/^\d+$/.test(req.headers['content-length'] ?? '') || Number(req.headers['content-length']) > 2048) return reject(413);
        let raw = '';
        req.setEncoding('utf8');
        for await (const chunk of req) raw += chunk;
        const data = JSON.parse(raw);
        if (!['login','logout','forgot','reset','activate','startChange','resendChange','finishChange'].includes(data?.action)) return reject(403);
        if (data.action !== 'logout' && limited(attempts,30)) return reject(429);
        body = JSON.stringify({action:data.action,name:data.name,password:data.password,code:data.code,email:data.email});
        headers.origin = upstream;
        headers['content-type'] = 'application/json';
      } else if (req.method !== 'GET') return reject(405);
      const target = new URL(path,upstream);
      for (const key of ['details','device','days','live']) {
        if (url.searchParams.has(key)) target.searchParams.set(key,url.searchParams.get(key));
      }
      const response = await fetch(target,{method:req.method,headers,body,redirect:'error',signal:AbortSignal.timeout(10000)});
      const token = response.headers.get('set-cookie')?.match(/^pbl6_admin=([a-f0-9]{64}|);/);
      if (token) res.setHeader('Set-Cookie','__Host-pbl6_team=' + token[1] + '; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + (token[1] ? 28800 : 0));
      res.setHeader('Content-Type',response.headers.get('content-type') || 'application/octet-stream');
      res.statusCode = response.status;
      if (response.body) await pipeline(Readable.fromWeb(response.body),res);
      else res.end();
    } catch (error) {
      if (!res.headersSent && !res.destroyed) reject(error instanceof SyntaxError ? 400 : 502);
      else res.destroy();
    }
  });
}

if (import.meta.main) teamServer(process.env.PBL6_FUNNEL_HOST).listen(3311,'0.0.0.0');
