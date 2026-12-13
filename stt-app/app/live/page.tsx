'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { toLiveGlossItem } from '../../src/components/LiveSigningCard';
import { liveSentence } from '../../src/lib/liveSentence';
import { loadSlrSettings, resolveSlrBaseUrl, toWsUrl } from '../../src/lib/slrSettings';
import { formatUserFacingState, startSlrSession, stopSlrSession, type SlrGlossRecord, type SlrWsEvent, type SlrUtteranceRecord, type SegmenterState } from '../../src/lib/slrClient';
import { speakSentence, stopSpeech } from '../../src/lib/slrTts';

function renderTurn(records: SlrGlossRecord[]) {
  const items = records.map(toLiveGlossItem);
  const labels = items.map(g => g.label);
  const uncertain = items.some(g => g.lowConfidence);
  return { raw: labels.join(' · '), sentence: uncertain ? null : liveSentence(labels), uncertain };
}

export default function Live() {
  const [online, connect] = useState(false);
  const [running, run] = useState(false);
  const [draining, drain] = useState(false);
  const [busy, wait] = useState(false);
  const [phase, state] = useState<SegmenterState>('UNKNOWN');
  const [draft, show] = useState<SlrGlossRecord[]>([]);
  const [last, finish] = useState<ReturnType<typeof renderTurn> | null>(null);
  const [error, warn] = useState('');
  const [speech, notify] = useState('');
  const [auto, enable] = useState(false);
  const voice = useRef(false);
  const audio = useRef<AudioContext | null>(null);
  const playing = useRef<AudioBufferSourceNode | null>(null);
  const generation = useRef(0);

  function silence() {
    generation.current++;
    playing.current?.stop();
    playing.current = null;
    stopSpeech();
    notify('');
  }

  function unlock() {
    if (window.AudioContext) {
      audio.current ??= new AudioContext();
      void audio.current.resume().catch(() => notify('Bấm Đọc lại để bật tiếng.'));
    }
  }

  async function read(text: string) {
    silence();
    const id = generation.current;
    if (window.speechSynthesis?.getVoices().some(v => v.lang.startsWith('vi'))) {
      speakSentence(text, notify);
      return;
    }
    try {
      const ctx = audio.current;
      if (!ctx) throw new Error();
      notify('Đang tạo tiếng Việt…');
      const res = await fetch('/api/live-voice', {method:'POST', headers:{'Content-Type':'text/plain'}, body:text});
      if (!res.ok) throw new Error();
      const pcm = new Int16Array(await res.arrayBuffer());
      if (id !== generation.current) return;
      if (ctx.state !== 'running') throw new Error();
      const buffer = ctx.createBuffer(1, pcm.length, Number(res.headers.get('X-Sample-Rate')));
      buffer.getChannelData(0).set(Float32Array.from(pcm, n => n / 32768));
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.onended = () => { if (id === generation.current) { playing.current = null; notify(''); } };
      playing.current = source;
      notify('Đang đọc…');
      source.start();
    } catch { if (id === generation.current) notify('Chưa phát được tiếng. Bấm Đọc lại.'); }
  }

  useEffect(() => {
    let dead = false;
    let socket: WebSocket;
    let retry: ReturnType<typeof setTimeout>;
    let session: string | null = null;
    const seen = new Set<string>();
    function reset(id: string | null) {
      session = id;
      seen.clear();
      show([]);
      finish(null);
      silence();
      warn('');
    }
    function closeTurn(u: SlrUtteranceRecord, audible: boolean) {
      if (seen.has(u.utterance_id)) return;
      seen.add(u.utterance_id);
      const turn = renderTurn(u.segments);
      finish(turn);
      show(prev => prev.filter(g => g.utterance_id !== u.utterance_id));
      if (audible && voice.current && turn.sentence) void read(turn.sentence);
    }
    function open() {
      const url = resolveSlrBaseUrl(loadSlrSettings().slrBaseUrl);
      socket = new WebSocket(toWsUrl(url) + '/ws/live');
      socket.onclose = () => {
        if (dead) return;
        connect(false);
        retry = setTimeout(open, 1800);
      };
      socket.onmessage = event => {
        if (dead) return;
        let m: SlrWsEvent & { session_id?: string };
        try { m = JSON.parse(event.data); } catch { return; }
        if (m.type === 'snapshot' || m.type === 'session_stopped') {
          const snap = m.snapshot;
          if (snap.session_id !== session) reset(snap.session_id);
          connect(true);
          run(snap.running);
          drain(snap.draining);
          state(snap.segmenter_state);
          warn(snap.last_error || '');
          for (const u of snap.utterances ?? []) closeTurn(u, false);
          show((snap.glosses ?? []).filter(g => !seen.has(g.utterance_id)));
        } else if (m.type === 'session_started') {
          reset(m.session_id ?? null);
          run(true);
          drain(false);
          state('UNKNOWN');
        } else if (m.session_id && m.session_id !== session) return;
        else if (m.type === 'status') state(m.segmenter_state);
        else if (m.type === 'error') warn(m.message);
        else if (m.type === 'error_cleared') warn('');
        else if (m.type === 'gloss_result' || m.type === 'gloss_corrected') {
          const g = m.gloss;
          if (!seen.has(g.utterance_id)) show(prev => prev.some(p => p.segment_id === g.segment_id)
            ? prev.map(p => p.segment_id === g.segment_id ? g : p) : [...prev, g]);
        } else if (m.type === 'utterance_ready') closeTurn(m.utterance, true);
      };
    }
    open();
    return () => { dead = true; clearTimeout(retry); socket?.close(); silence(); void audio.current?.close(); audio.current = null; };
  }, []);

  async function toggle() {
    wait(true);
    warn('');
    try {
      const settings = loadSlrSettings();
      const url = resolveSlrBaseUrl(settings.slrBaseUrl);
      const snap = running ? await stopSlrSession(url) : await startSlrSession(url, settings.cameraIndex);
      run(snap.running);
      drain(snap.draining);
    } catch (e) { warn(e instanceof Error ? e.message : 'Kiểm tra camera và thử lại.'); }
    finally { wait(false); }
  }
  const current = renderTurn(draft);
  const btn = 'rounded-xl border border-slate-300 px-4 py-3 font-semibold disabled:opacity-50';
  return <main className="mx-auto flex min-h-dvh max-w-5xl flex-col gap-5 px-5 py-5 sm:px-10">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <Link href="/" className="py-3 font-semibold text-slate-600">← Hội thoại</Link>
      <button className={btn + ' bg-slate-900 text-white'} disabled={!online || busy || draining} onClick={toggle}>
        {running ? 'Dừng ký' : 'Bắt đầu ký'}
      </button>
    </header>
    <section className="flex flex-1 flex-col justify-center gap-5 rounded-3xl border border-slate-200 bg-white p-6 sm:p-10">
      <div role="status" className="font-bold text-teal-800">{online ? formatUserFacingState(running, draining, phase) : 'Đang kết nối lại với máy nhận dạng…'}</div>
      {error && <p role="alert" className="break-words text-red-800">{error}</p>}
      <div aria-live="polite">
        <h1 className="text-[clamp(2rem,5.8vw,4.5rem)] font-bold leading-tight tracking-tight">
          {last?.sentence || last?.raw || current.raw || (running ? 'Hãy ký trong khung hình' : 'Giao tiếp bằng ký hiệu')}
        </h1>
        {last && !last.sentence && <p className="mt-3 text-xl text-amber-900">{last.uncertain ? 'Có từ chưa chắc. Hãy ký lại.' : 'Chưa ghép được câu. Hãy diễn đạt lại.'}</p>}
      </div>
      {last?.sentence && <p className="text-lg text-slate-500">{last.raw}</p>}
      {last && current.raw && <p className="text-2xl text-teal-800">Đang ký · {current.raw}</p>}
      <p className="text-slate-600">{running ? 'Hạ tay và nghỉ giữa hai câu.' : 'Bật camera một lần để ký nhiều câu.'}</p>
    </section>
    <footer className="flex flex-wrap items-center gap-3">
      <button className={btn} aria-pressed={auto} onClick={() => {
        voice.current = !auto;
        enable(!auto);
        if (auto) silence(); else unlock();
      }}>Tự đọc câu mới · {auto ? 'Bật' : 'Tắt'}</button>
      <button className={btn} disabled={!last?.sentence} onClick={() => { unlock(); if (last?.sentence) void read(last.sentence); }}>Đọc lại</button>
      <span role="status">{speech}</span>
    </footer>
  </main>;
}
