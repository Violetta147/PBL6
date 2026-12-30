'use client';

import { useEffect, useRef, useState } from 'react';
import type { Message } from '../contracts';

type Piece = { key: string; label: string; start: number; end: number };
type State = 'loading' | 'ready' | 'playing' | 'paused' | 'blocked' | 'error';
const clipUrl = (key: string) => key.startsWith('vsl07b:')
  ? '/video-comparison/clip?id=' + encodeURIComponent(key.slice(7))
  : '/api/text-to-sign?key=' + encodeURIComponent(key);
const button = 'min-h-11 min-w-11 rounded-lg border border-slate-300 px-2 text-lg font-semibold text-slate-900 hover:bg-teal-50 disabled:opacity-40';

function VideoSlot({ piece, active, rate, playing, onState, onEnd, onRegister }: {
  piece: Piece; active: boolean; rate: number; playing: boolean;
  onState: (state: State) => void; onEnd: () => void; onRegister: (video: HTMLVideoElement | null) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');

  useEffect(() => {
    const el = video.current!;
    let url = '';
    let cancelled = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      if (!cancelled) setStatus('error');
    }, 12000);
    void fetch(clipUrl(piece.key), { signal: controller.signal, cache: 'no-store' }).then(async response => {
      if (!response.ok) throw Error();
      const data = await response.blob();
      if (!data.size) throw Error();
      if (!cancelled && !controller.signal.aborted) el.src = url = URL.createObjectURL(data);
    }).catch(() => { if (!cancelled) setStatus('error'); });
    const ready = () => { clearTimeout(timeout); if (!cancelled) setStatus('loaded'); };
    const error = () => { clearTimeout(timeout); if (!cancelled) setStatus('error'); };
    el.addEventListener('loadeddata', ready);
    el.addEventListener('error', error);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      controller.abort();
      el.removeEventListener('loadeddata', ready);
      el.removeEventListener('error', error);
      el.pause();
      el.removeAttribute('src');
      el.load();
      if (url) URL.revokeObjectURL(url);
    };
  }, [piece.key]);

  useEffect(() => {
    if (!active) return;
    onRegister(video.current);
    return () => onRegister(null);
  }, [active, onRegister]);

  useEffect(() => {
    if (video.current) video.current.playbackRate = rate;
  }, [rate]);

  useEffect(() => {
    if (!active) return;
    if (status !== 'loaded') { onState(status); return; }
    const el = video.current!;
    let current = true;
    if (playing) void el.play().catch(error => {
      if (!current) return;
      onState(error?.name === 'NotAllowedError' ? 'blocked' : 'error');
    });
    else { el.pause(); onState('paused'); }
    return () => { current = false; };
  }, [active, status, playing, onState]);

  return <video ref={video} hidden={!active} muted playsInline preload="auto"
    aria-label={piece.label} onEnded={active ? onEnd : undefined}
    onPlaying={active ? () => onState('playing') : undefined}
    className="h-full w-full object-contain" />;
}

export function SignPlayback({ message, onDone, onFailure }: {
  message: Message; onDone: () => void; onFailure: () => void;
}) {
  const metadata = message.textToSign;
  const parts: Piece[] = metadata?.status === 'ready' ? metadata.segments.flatMap(
    ({ keys, label, start, end }) => keys.map(key => ({ key, label, start, end }))) : [];
  const [index, setIndex] = useState(0);
  const [generation, setGeneration] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [state, setState] = useState<State>('loading');
  const [verified, setVerified] = useState(false);
  const video = useRef<HTMLVideoElement | null>(null);
  const register = useRef((el: HTMLVideoElement | null) => { video.current = el; }).current;
  const notice = useRef(onFailure);
  notice.current = onFailure;

  useEffect(() => {
    if (message.textToSign?.status !== 'ready') return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort('timeout'), 12000);
    const keys = message.textToSign.segments.flatMap(s => s.keys);
    void fetch('/api/text-to-sign', { method: 'POST', body: JSON.stringify(keys), signal: controller.signal })
      .then(response => {
        if (!response.ok) throw Error();
        if (!controller.signal.aborted) setVerified(true);
      })
      .catch(() => { if (!controller.signal.aborted || controller.signal.reason === 'timeout') setState('error'); })
      .finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [message, generation]);

  useEffect(() => { if (state === 'error') notice.current(); }, [state]);

  if (!parts.length) return null;
  const piece = parts[index];
  function replay(from: number) {
    setPlaying(true);
    setVerified(false);
    setState('loading');
    setIndex(from);
    setGeneration(n => n + 1);
  }
  function toggle() {
    if (state === 'error') { replay(index); return; }
    if (playing && state !== 'blocked') { video.current?.pause(); setPlaying(false); return; }
    setPlaying(true);
    // A user gesture can unlock playback immediately when autoplay was rejected.
    void video.current?.play().catch(error => setState(error?.name === 'NotAllowedError' ? 'blocked' : 'error'));
  }
  const playLabel = state === 'error' ? 'Thử lại' : playing && state !== 'blocked' ? 'Tạm dừng' : 'Phát';
  const mode = metadata?.status === 'ready' && metadata.mode === 'reviewed_sentence' ? 'Câu đã duyệt'
    : metadata?.status === 'ready' && metadata.mode === 'fingerspelling' ? 'Ký hiệu và đánh vần' : 'Ký hiệu theo từ/cụm';
  return <section aria-label="Trình phát ký hiệu" className="flex min-h-0 flex-1 flex-col gap-1 px-3 pb-1" data-testid="sign-playback">
    <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl bg-slate-950">
      {verified && [index, index + 1].filter(i => i < parts.length).map(i => (
        <VideoSlot key={generation + ':' + i} piece={parts[i]} active={i === index} rate={speed} playing={playing}
          onRegister={register} onState={setState}
          onEnd={() => {
            if (index + 1 >= parts.length) onDone();
            else { setState('loading'); setIndex(index + 1); }
          }}/>
      ))}
      {(state === 'error' || state === 'blocked' || state === 'loading') &&
        <div className="absolute inset-0 flex items-center justify-center bg-slate-900/80 px-3 py-2 text-white">
          {state === 'blocked' ? <button className="min-h-11 min-w-20 text-3xl" aria-label="Bắt đầu phát video" onClick={toggle}>▶</button>
            : <p role={state === 'error' ? 'alert' : 'status'}>{state === 'error'
              ? '⚠ Chưa phát được video. Hãy thử lại.' : 'Đang tải video…'}</p>}
        </div>}
    </div>
    <p className="max-h-[24vh] shrink-0 overflow-auto whitespace-pre-wrap break-words text-center text-xl font-semibold" data-testid="sign-playback-text">
      {message.text.slice(0, piece.start)}<mark className="bg-teal-100 underline decoration-teal-800 decoration-2">
        {message.text.slice(piece.start, piece.end)}</mark>{message.text.slice(piece.end)}
    </p>
    <div className="flex flex-wrap items-center justify-center gap-2">
      <button type="button" className={button} aria-label={playLabel} title={playLabel} onClick={toggle}
        disabled={state === 'loading'}>{state === 'error' ? '↻' : playing && state !== 'blocked' ? '⏸' : '▶'}</button>
      <button type="button" className={button} aria-label="Xem lại từ đầu" title="Xem lại từ đầu" onClick={() => replay(0)}>↶</button>
      <button type="button" className={button} aria-label={speed === 1 ? 'Phát chậm' : 'Phát tốc độ bình thường'}
        aria-pressed={speed !== 1} onClick={() => setSpeed(speed === 1 ? 0.75 : 1)}>{speed === 1 ? '1×' : '0,75×'}</button>
      <button type="button" className={button} aria-label="Đóng video" title="Đóng video" onClick={onDone}>✕</button>
      <span className="text-sm text-slate-700" data-testid="sign-playback-progress">{mode} · {index + 1}/{parts.length}</span>
    </div>
  </section>;
}
