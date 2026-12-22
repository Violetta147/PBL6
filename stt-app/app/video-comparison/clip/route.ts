import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { requireLocalOrigin } from '../../../src/server/http';

// Read individual samples only on the kiosk. Keep the library out of public/ and standalone.
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get('id') ?? '';
  const peer = request.headers.get('x-forwarded-for');
  if (process.env.PBL6_ADMIN_ONLY === '1' || request.headers.has('forwarded') ||
      (peer && !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer)) ||
      request.headers.get('sec-fetch-site') !== 'same-origin' || !/^(0|[1-9]\d?|[1-3]\d\d)$/.test(id)) {
    return new Response(null, { status: 404 });
  }
  try {
    requireLocalOrigin(request);
    const root = process.env.PBL6_VSL400_DIR || join(process.cwd(), '.local', 'vsl400');
    const data = await readFile(join(root, id + '.mp4'));
    return new Response(new Uint8Array(data), {
      headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin' },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
