import { requireCompanionReadOrigin } from '../../../src/server/http';

async function loadVoice() {
  // @ts-expect-error Emscripten distribution has no TypeScript declarations.
  const { default: init } = await import('@echogarden/espeak-ng-emscripten');
  const module = await init();
  const voice = new module.eSpeakNGWorker();
  if (voice.set_voice('vi') !== 0) throw new Error('Vietnamese voice unavailable');
  voice.set_rate(150);
  return voice;
}
let engine: ReturnType<typeof loadVoice> | undefined;

export async function POST(request: Request) {
  try { requireCompanionReadOrigin(request); }
  catch { return new Response(null, { status: 403 }); }
  if (!request.headers.get('origin') || request.headers.get('content-type') !== 'text/plain' ||
      Number(request.headers.get('content-length') ?? Infinity) > 512) {
    return new Response(null, {status:400});
  }
  const text = await request.text();
  if (!/^[\p{L} ]{1,120}\.$/u.test(text)) return new Response(null, {status:400});
  try {
    const voice = await (engine ??= loadVoice());
    const samples: Buffer[] = [];
    voice.synthesize(text, (pcm: Int16Array) => {
      if (pcm.length) samples.push(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
      return 0;
    });
    return new Response(new Uint8Array(Buffer.concat(samples)), {headers:{
      'Content-Type':'application/octet-stream', 'Cache-Control':'no-store',
      'X-Sample-Rate':String(voice.get_samplerate())
    }});
  } catch {
    engine = undefined;
    return new Response(null, {status:503});
  }
}
