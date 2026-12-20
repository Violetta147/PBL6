import { createServer, request } from 'node:http';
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
      const publicFile = asset || path === '/favicon.ico';
      if (!publicFile && !['/admin','/api/admin','/api/admin/overview','/api/admin/conversation-sync'].includes(path)) return reject(404);
      const headers = { host, 'x-pbl6-funnel':'1' };
      const cookie = req.headers.cookie?.match(/(?:^|;\s*)__Host-pbl6_admin=([a-f0-9]{64})(?:;|$)/);
      if (cookie && !publicFile) headers.cookie = '__Host-pbl6_admin=' + cookie[1];
      let body;
      if (req.method === 'POST') {
        if (path !== '/api/admin' || req.headers.origin !== origin || req.headers['content-type'] !== 'application/json') return reject(403);
        if (!/^\d+$/.test(req.headers['content-length'] ?? '') || Number(req.headers['content-length']) > 4096) return reject(413);
        let raw = '';
        req.setEncoding('utf8');
        for await (const chunk of req) raw += chunk;
        const data = JSON.parse(raw);
        if (typeof data?.action !== 'string') return reject(400);
        if (['login','setup','forgot','reset','activate','startChange','resendChange','finishChange'].includes(data.action)
            && limited(attempts,30)) return reject(429);
        body = raw;
        headers.origin = origin;
        headers['content-type'] = 'application/json';
        headers['content-length'] = Buffer.byteLength(raw);
      } else if (req.method !== 'GET') return reject(405);
      const target = new URL(path,upstream);
      for (const key of [
        'details','device','days','live','id','view','kind','syncConfig',
        'paginated','page','pageSize','q','topic','source','from','to','hour','depth','sort',
        'alertStatus','alertSeverity','alertPage','readingPage','auditPage',
      ]) {
        if (url.searchParams.has(key)) target.searchParams.set(key,url.searchParams.get(key));
      }
      const response = await new Promise((resolve, rejectUpstream) => {
        // Preserve the validated Funnel authority. Fetch supplies the upstream host instead.
        const upstreamRequest = request(target,{method:req.method,headers,signal:AbortSignal.timeout(10000)},resolve);
        upstreamRequest.on('error',rejectUpstream);
        upstreamRequest.end(body);
      });
      const session = response.headers['set-cookie']?.find(value => value.startsWith('__Host-pbl6_admin='));
      if (session) res.setHeader('Set-Cookie',session);
      res.setHeader('Content-Type',response.headers['content-type'] || 'application/octet-stream');
      res.statusCode = response.statusCode;
      await pipeline(response,res);
    } catch (error) {
      if (!res.headersSent && !res.destroyed) reject(error instanceof SyntaxError ? 400 : 502);
      else res.destroy();
    }
  });
}

if (import.meta.main) teamServer(process.env.PBL6_FUNNEL_HOST).listen(3311,'0.0.0.0');
