'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { Conversation, Message } from '../../src/contracts';
import { LiveGlossPicker, toLiveGlossItem } from '../../src/components/LiveSigningCard';
import { PhoneRecorder } from '../../src/components/PhoneRecorder';
import { useCompanion } from '../../src/lib/companion';
import { MessageCard, MessageText } from '../../src/components/MessageCard';
import {
  DEFAULT_SLR_SETTINGS,
  loadSlrSettings,
  resolveSlrBaseUrl,
  toWsUrl,
  type SlrSettings,
} from '../../src/lib/slrSettings';
import {
  formatUserFacingState,
  pickSlrCandidate,
  startSlrSession,
  stopSlrSession,
  type SegmenterState,
  type SlrGlossRecord,
  type SlrTopCandidate,
  type SlrWsEvent,
} from '../../src/lib/slrClient';

export default function CompanionPage() {
  const [hasMounted, setHasMounted] = useState(false);
  const [slrSettings, setSlrSettings] = useState<SlrSettings>(DEFAULT_SLR_SETTINGS);
  const [wsConnected, setWsConnected] = useState(false);
  const [running, setRunning] = useState(false);
  const [draining, setDraining] = useState(false);
  const [busy, setBusy] = useState(false);
  const [segmenterState, setSegmenterState] = useState<SegmenterState>('UNKNOWN');
  const [liveGlosses, setLiveGlosses] = useState<SlrGlossRecord[]>([]);
  const [latestUtterance, setLatestUtterance] = useState<string>('');
  const [errorText, setErrorText] = useState<string | null>(null);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string>('');
  const [messages, setMessages] = useState<Message[]>([]);

  const seenSegIdsRef = useRef<Set<string>>(new Set());
  const activeSessionKeyRef = useRef<string | null>(null);
  const activeSessionIdRef = useRef<string | null>(null);
  const [pin, setPin] = useState('');
  const [secure, setSecure] = useState(false);
  const [limit, setLimit] = useState(120);
  const [history, setHistory] = useState(false);
  const phone = useCompanion(data => {
    setMessages(data.messages ?? []);
    setSelectedConvId(data.conversation?.id ?? '');
    if (data.maxRecordSeconds) setLimit(data.maxRecordSeconds);
  });

  useEffect(() => {
    setSecure(window.isSecureContext && !!navigator.mediaDevices?.getUserMedia);
    setHasMounted(true);
    setSlrSettings(loadSlrSettings());
  }, []);

  const slrBaseUrl = useMemo(
    () =>
      hasMounted
        ? window.location.protocol === 'https:' ? window.location.origin + '/slr' : resolveSlrBaseUrl(slrSettings.slrBaseUrl)
        : 'http://127.0.0.1:8765',
    [hasMounted, slrSettings.slrBaseUrl]
  );

  useEffect(() => {
    if (phone.token) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const listRes = await fetch('/api/conversations', { cache: 'no-store' });
        if (!listRes.ok || stopped) return;
        const list: Conversation[] = await listRes.json();
        if (stopped) return;
        setConversations(list);
        const id = history && selectedConvId ? selectedConvId : list[0]?.id;
        if (!id) { setMessages([]); return; }
        const res = await fetch('/api/conversations/' + encodeURIComponent(id), { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (!stopped) setMessages(data.messages ?? []);
      } catch { /* retry on next refresh */ }
      finally { if (!stopped) timer = setTimeout(refresh, 3000); }
    }
    void refresh();
    return () => { stopped = true; clearTimeout(timer); };
  }, [phone.token, selectedConvId, history]);

  useEffect(() => {
    if (!hasMounted) return;
    let disposed = false;
    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (disposed) return;
      try {
        ws = new WebSocket(`${toWsUrl(slrBaseUrl)}/ws/live`);
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        setWsConnected(true);
        setErrorText(null);
      };

      ws.onclose = () => {
        setWsConnected(false);
        scheduleReconnect();
      };

      ws.onerror = () => {};

      ws.onmessage = (event) => {
        let msg: SlrWsEvent;
        try {
          msg = JSON.parse(String(event.data)) as SlrWsEvent;
        } catch {
          return;
        }

        if (msg.type === 'snapshot') {
          const snap = msg.snapshot;
          activeSessionIdRef.current = snap.session_id;
          const sessionKey = snap.session_id ? `${snap.session_id}:${snap.epoch}` : null;
          if (sessionKey && sessionKey !== activeSessionKeyRef.current) {
            activeSessionKeyRef.current = sessionKey;
            seenSegIdsRef.current.clear();
          }
          setRunning(Boolean(snap.running));
          setDraining(Boolean(snap.draining));
          setSegmenterState(snap.segmenter_state ?? 'UNKNOWN');

          const closedUtt = new Set(
            (snap.utterances ?? []).map((u) => u.utterance_id)
          );
          for (const g of snap.glosses ?? []) {
            seenSegIdsRef.current.add(g.segment_id);
          }
          setLiveGlosses(
            (snap.glosses ?? []).filter((g) => !closedUtt.has(g.utterance_id))
          );
          const lastUtt = snap.utterances?.[snap.utterances.length - 1];
          if (!lastUtt) setLatestUtterance('');
          if (lastUtt) {
            setLatestUtterance(lastUtt.segments?.length
              ? lastUtt.segments.map((g) => toLiveGlossItem(g).label).join(' ')
              : lastUtt.raw_glosses.join(' '));
          }
        } else if (msg.type === 'session_started') {
          activeSessionIdRef.current = msg.session_id ?? null;
          seenSegIdsRef.current.clear();
          setLiveGlosses([]);
          setLatestUtterance('');
          setRunning(true);
          setDraining(false);
          setSegmenterState('UNKNOWN');
          setErrorText(null);
        } else if (msg.type === 'status') {
          setSegmenterState(msg.segmenter_state ?? 'UNKNOWN');
        } else if (msg.type === 'gloss_result') {
          if (seenSegIdsRef.current.has(msg.gloss.segment_id)) return;
          seenSegIdsRef.current.add(msg.gloss.segment_id);
          setLiveGlosses((prev) => [...prev, msg.gloss]);
        } else if (msg.type === 'gloss_corrected') {
          if (msg.session_id !== activeSessionIdRef.current) return;
          setLiveGlosses((prev) => prev.map((g) => g.segment_id === msg.gloss.segment_id ? msg.gloss : g));
        } else if (msg.type === 'utterance_ready') {
          const utt = msg.utterance;
          const joined = utt.segments?.length
            ? utt.segments.map((g) => toLiveGlossItem(g).label).join(' ')
            : (utt.raw_glosses ?? []).join(' ');
          setLatestUtterance(joined);
          setLiveGlosses((prev) =>
            prev.filter((g) => g.utterance_id !== msg.utterance.utterance_id)
          );
        } else if (msg.type === 'session_stopped') {
          setRunning(Boolean(msg.snapshot?.running));
          setDraining(Boolean(msg.snapshot?.draining));
        } else if (msg.type === 'error') {
          setErrorText(msg.message);
        } else if (msg.type === 'error_cleared') {
          setErrorText(null);
        }
      };
    };

    const scheduleReconnect = () => {
      if (disposed || timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        connect();
      }, 2500);
    };

    connect();
    return () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        // Ignore close errors.
      }
    };
  }, [hasMounted, slrBaseUrl]);

  const handleToggleSession = async () => {
    if (busy || !wsConnected) return;
    if (running && !window.confirm('Dừng phiên ký trên cả hai thiết bị?')) return;
    setBusy(true);
    setErrorText(null);
    try {
      if (running || draining) {
        const snap = await stopSlrSession(slrBaseUrl);
        setRunning(Boolean(snap.running));
        setDraining(Boolean(snap.draining));
      } else {
        seenSegIdsRef.current.clear();
        setLiveGlosses([]);
        const snap = await startSlrSession(slrBaseUrl, slrSettings.cameraIndex);
        activeSessionIdRef.current = snap.session_id;
        setRunning(Boolean(snap.running));
        setDraining(Boolean(snap.draining));
        setSegmenterState(snap.segmenter_state ?? 'UNKNOWN');
      }
    } catch (error) {
      setErrorText(
        error instanceof Error
          ? error.message
          : `Không kết nối được máy chủ SLR (${slrBaseUrl}).`
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePickCandidate = async (segmentId: string, candidate: SlrTopCandidate) => {
    const sessionId = activeSessionIdRef.current;
    if (!sessionId) return;
    setErrorText(null);
    try {
      const gloss = await pickSlrCandidate(slrBaseUrl, sessionId, segmentId, candidate.label_id);
      if (activeSessionIdRef.current === sessionId) {
        setLiveGlosses((prev) => prev.map((g) => g.segment_id === segmentId ? gloss : g));
      }
    } catch (error) {
      if (activeSessionIdRef.current === sessionId) {
        setErrorText(error instanceof Error ? error.message : 'Không xác nhận được từ này.');
      }
    }
  };

  const latest = messages.at(-1);
  const status = wsConnected ? formatUserFacingState(running, draining, segmenterState) : 'Đang kết nối lại…';
  return (
    <main className="mx-auto flex h-dvh max-w-2xl flex-col bg-slate-50 text-slate-900">
      <header className="flex shrink-0 items-center justify-between gap-2 bg-slate-900 px-4 py-2 text-white">
        <div>
          <h1 className="text-xl font-semibold">Đồng hành</h1>
          <p className="text-sm text-slate-200">{phone.paired ? 'Đã ghép điện thoại' : 'Hội thoại'}</p>
        </div>
        <button className="min-h-12 rounded-xl px-3 font-semibold ring-1 ring-slate-500"
          onClick={() => { if (history && !phone.token) setSelectedConvId(''); setHistory(!history); }}>{history ? 'Trực tiếp' : 'Lịch sử'}</button>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {history ? <>
          {!phone.token && <select className="min-h-12 w-full rounded-xl border bg-white px-3" aria-label="Chọn hội thoại"
            value={selectedConvId || conversations[0]?.id || ''} onChange={e => setSelectedConvId(e.target.value)}>
            {conversations.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>}
          {!messages.length && <p>Chưa có tin nhắn.</p>}
          {messages.map(m => <MessageCard key={m.id} message={m} compact/>)}
        </> : <>
          <section aria-live="polite" className="rounded-3xl bg-teal-100 p-5 text-teal-950">
            <p className="text-sm font-semibold text-teal-800">{latest ? 'Tin nhắn mới nhất' : 'Hội thoại'}</p>
            <p className="mt-2 whitespace-pre-wrap break-words text-[28px] font-semibold leading-tight">
              {latest ? <MessageText message={latest}/> : 'Chờ tin nhắn đầu tiên'}
            </p>
          </section>
          <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h2 className="font-semibold">Ký hiệu</h2><p role="status" className="text-sm text-slate-600">{status}</p></div>
              <button data-testid="companion-session-button" disabled={!wsConnected || busy || draining}
                onClick={handleToggleSession}
                className={`min-h-12 rounded-xl border px-3 font-semibold disabled:text-slate-500 ${running ? 'text-red-800' : 'text-teal-800'}`}>
                {draining ? 'Đang hoàn tất…' : running ? 'Dừng ký' : 'Bắt đầu ký'}
              </button>
            </div>
            {errorText && <p role="alert" className="text-red-800">{errorText}</p>}
            {(running || liveGlosses.length > 0) && <LiveGlossPicker key={activeSessionIdRef.current}
              glosses={liveGlosses.map(toLiveGlossItem)} onPickCandidate={handlePickCandidate} emptyText="Chờ ký hiệu mới…"/>}
            {latestUtterance && <p className="break-words text-slate-600">Kết quả nhận dạng gần nhất · {latestUtterance}</p>}
          </section>
        </>}
      </div>
      <footer className="shrink-0 border-t border-slate-200 bg-white p-4">
        {phone.problem && <p role="alert" className="mb-2 text-red-800">{phone.problem}</p>}
        {!hasMounted ? null : !secure ? <p className="text-slate-700">Mở Đồng hành qua HTTPS để dùng micro điện thoại.</p>
          : phone.token ? <PhoneRecorder key={phone.token} token={phone.token} maxSeconds={limit} send={phone.send}/>
          : <form className="space-y-2" onSubmit={e => {
            e.preventDefault();
            setMessages([]);
            void phone.connect({ code: pin });
            setHistory(false);
            setPin('');
          }}>
            <label htmlFor="pin" className="text-sm text-slate-700">Chọn “Ghép điện thoại” trên thiết bị chính để lấy mã dùng micro.</label>
            <div className="flex gap-2">
              <input id="pin" inputMode="numeric" autoComplete="one-time-code" placeholder="Mã 6 số" value={pin}
                onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 text-xl"/>
              <button className="min-h-12 rounded-xl bg-teal-700 px-4 font-semibold text-white disabled:bg-slate-500" disabled={pin.length !== 6}>Ghép nối</button>
            </div>
          </form>}
      </footer>
    </main>
  );
}
