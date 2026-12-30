import { NextResponse } from 'next/server';
import { readFile } from 'node:fs/promises';
import { PLAYLIST_LIMIT } from '../../../src/lib/textToSign';
import { clipForKiosk, localVideoRequest, textToSignEnabled, validatePlaylist } from '../../../src/server/textToSign';
import { boundedBody } from '../../../src/server/http';

const headers = { 'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin' };
const notFound = () => new Response(null, { status: 404, headers });
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const key = new URL(request.url).searchParams.get('key');
  if (!key) return NextResponse.json({ enabled: localVideoRequest(request) && textToSignEnabled() }, { headers });
  if (!localVideoRequest(request) || !/^(abc|tone|phrase):[a-z0-9_-]{1,60}$/.test(key)) return notFound();
  try {
    const path = await clipForKiosk(key);
    if (!path) return notFound();
    return new Response(new Uint8Array(await readFile(path)), { headers: { ...headers, 'Content-Type': 'video/mp4' } });
  } catch { return notFound(); }
}

export async function POST(request: Request) {
  if (!localVideoRequest(request)) return notFound();
  try {
    const keys: unknown = JSON.parse(new TextDecoder().decode(await boundedBody(request, 8192)));
    if (!Array.isArray(keys) || !keys.length || keys.length > PLAYLIST_LIMIT ||
        keys.some(key => typeof key !== 'string' || key.length > 70) || !await validatePlaylist(keys)) return notFound();
    return new Response(null, { status: 204, headers });
  } catch { return notFound(); }
}
