'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeftIcon, CameraIcon, SquareIcon } from '../../src/components/Icons';
import { fetchSlrState, signingIndicator, type SlrSnapshot } from '../../src/lib/slrClient';
import { loadSlrSettings, resolveSlrBaseUrl } from '../../src/lib/slrSettings';
import { align, type PredictedSegment } from './alignment';
import { Player } from './Player';
import samples from './samples.json';
import './comparison.css';

type ComparisonVideoInfo = {
  session_id: string;
  status: 'pending' | 'ready' | 'error';
  url?: string;
  media_type?: string;
  duration?: number;
  error?: string;
};
type RecordedVideoState = {
  base: string;
  sessionId: string;
  status: 'pending' | 'ready' | 'error';
  url?: string;
};
type Snapshot = SlrSnapshot & {
  comparison?: boolean;
  comparison_video?: ComparisonVideoInfo | null;
  incomplete_events?: { reason: string }[];
};
type Session = { base: string; id: string };
const stopUrl = (s: Session) => s.base + '/api/comparison/stop?session_id=' + encodeURIComponent(s.id);

async function post(url: string): Promise<Snapshot> {
  const res = await fetch(url, { method: 'POST' });
  if (res.status === 404) throw Error('Máy nhận dạng chưa có chế độ so sánh.');
  if (res.status === 409) throw Error('Camera đang bận hoặc phiên ký đã thay đổi.');
  if (!res.ok) throw Error('Không kết nối được với camera.');
  return res.json();
}

export default function Comparison() {
  const [choice, setChoice] = useState(0);
  const [prediction, setPrediction] = useState<PredictedSegment[] | null>(null);
  const [recordedVideo, setRecordedVideo] = useState<RecordedVideoState | null>(null);
  const [active, setActive] = useState<Session | null>(null);
  const [snap, setSnap] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [previewFailed, setPreviewFailed] = useState(false);
  const current = useRef<Session | null>(null);
  const sample = samples[choice];
  const comparing = prediction !== null;
  const slots = align(sample.glosses, prediction ?? []);
  const indicator = signingIndicator(true, false, snap?.segmenter_state ?? 'UNKNOWN', snap?.arms);
  const locked = !!active || busy;

  useEffect(() => {
    const leave = () => {
      if (current.current) void fetch(stopUrl(current.current), { method: 'POST', keepalive: true }).catch(() => {});
    };
    window.addEventListener('pagehide', leave);
    return () => { window.removeEventListener('pagehide', leave); leave(); };
  }, []);

  useEffect(() => {
    if (!active || busy) return;
    let gone = false;
    let timer: number;
    const check = async () => {
      try {
        const state: Snapshot = await fetchSlrState(active.base);
        if (gone) return;
        if (state.session_id !== active.id || !state.running) {
          current.current = null;
          setActive(null);
          setError('Phiên ký đã dừng. Hãy bắt đầu lại.');
          return;
        }
        setSnap(state);
        setError(state.last_error ? 'Máy nhận dạng gặp lỗi. Hãy kiểm tra camera và Vision.' : '');
      } catch {
        if (!gone) setError('Mất kết nối với máy nhận dạng. Đang thử lại…');
      }
      if (!gone) timer = window.setTimeout(check, 300);
    };
    void check();
    return () => { gone = true; clearTimeout(timer); };
  }, [active, busy]);

  useEffect(() => {
    if (!recordedVideo || recordedVideo.status !== 'pending' || active) return;
    let gone = false;
    let timer: number;
    const deadline = Date.now() + 60_000;
    const poll = async () => {
      try {
        const state: Snapshot = await fetchSlrState(recordedVideo.base);
        if (gone) return;
        const info = state.comparison_video;
        if (state.session_id !== recordedVideo.sessionId || !info) {
          setRecordedVideo(null);
          return;
        }
        if (info.status === 'ready' && info.url) {
          setRecordedVideo({ ...recordedVideo, status: 'ready', url: recordedVideo.base + info.url });
          return;
        }
        if (info.status === 'error') {
          setRecordedVideo({ ...recordedVideo, status: 'error' });
          return;
        }
      } catch {
        // Keep polling briefly while the background export finishes.
      }
      if (!gone && Date.now() < deadline) timer = window.setTimeout(poll, 300);
      else if (!gone) setRecordedVideo({ ...recordedVideo, status: 'error' });
    };
    timer = window.setTimeout(poll, 300);
    return () => { gone = true; clearTimeout(timer); };
  }, [recordedVideo, active]);

  function choose(n: number) {
    setChoice(n % samples.length);
    setPrediction(null);
    setRecordedVideo(null);
    setError('');
    setSnap(undefined);
  }

  async function toggle() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (!active) {
        const settings = loadSlrSettings();
        const base = resolveSlrBaseUrl(settings.slrBaseUrl);
        const started = await post(base + '/api/comparison/start?camera_index=' + settings.cameraIndex);
        if (!started.session_id || !started.running || !started.comparison) throw Error('Camera chưa sẵn sàng.');
        current.current = { base, id: started.session_id };
        setPreviewFailed(false);
        setActive(current.current);
        setSnap(started);
        setPrediction(null);
        setRecordedVideo(null);
      } else {
        const final = await post(stopUrl(active));
        if (final.session_id !== active.id || !final.comparison || final.running || final.draining) {
          throw Error('Không nhận được kết quả của lượt ký này.');
        }
        current.current = null;
        setActive(null);
        setSnap(final);
        setPrediction(final.glosses.map(g => ({ label: g.raw.top1_label, start: g.start, end: g.end })));
        const info = final.comparison_video;
        setRecordedVideo(info ? {
          base: active.base,
          sessionId: final.session_id,
          status: info.status,
          url: info.url ? active.base + info.url : undefined,
        } : null);
        if (final.last_error || final.queue_depth) setError('Phiên ký bị gián đoạn. Kết quả có thể chưa đầy đủ.');
        else if (final.incomplete_events?.some(e => e.reason === 'end_of_file')) setError('Đoạn cuối chưa chốt. Hạ tay và chờ Sẵn sàng trước khi kết thúc.');
      }
    } catch (err) {
      setError(err instanceof Error && !(err instanceof TypeError) ? err.message : 'Không kết nối được với máy nhận dạng.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="vc">
    <header>
      {!locked && <a href="/" aria-label="Về hội thoại"><ArrowLeftIcon /></a>}
      <h1>{active ? 'Đang ký' : comparing ? 'Đối chiếu' : 'Ký theo mẫu'}</h1>
      <select aria-label="Chọn câu Lite" value={choice} disabled={locked} onChange={e => choose(Number(e.target.value))}>
        {samples.map((s, i) => <option key={s.id} value={i}>{s.id} · {s.sentence}</option>)}
      </select>
      {!locked && <>
        <button onClick={() => choose(choice + 1)}>Câu tiếp <ArrowLeftIcon className="rotate-180" size={20} /></button>
        <button aria-label="Câu ngẫu nhiên" title="Câu ngẫu nhiên" onClick={() => choose(choice + 1 + Math.floor(Math.random() * (samples.length - 1)))}>
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 6h2c5 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3-1 4.5-3M14 8c1.5-2 2.5-2 4-2h3m-3-3 3 3-3 3" />
          </svg>
        </button>
      </>}
    </header>
    {error && <p className="vc-error" role="alert">{error}</p>}
    {busy ? <div className="vc-busy" role="status">{active ? 'Đang chốt kết quả…' : 'Đang mở camera…'}</div> :
      active ? <>
        <div className="vc-live">
          <img src={active.base + '/video_feed'} alt="Camera của người ký" onError={() => setPreviewFailed(true)} />
          <div role="status">
            <strong style={{ color: indicator.color }}>{indicator.label}</strong>
            <p>{previewFailed ? 'Không xem được hình từ camera.' : indicator.detail}</p>
            {(snap?.segmenter_state === 'CAPTURING' || snap?.segmenter_state === 'END_PENDING') &&
              <p>Hạ tay để chốt ký hiệu.</p>}
            <p>Đã nhận {snap?.glosses.length ?? 0} ký hiệu</p>
          </div>
        </div>
        <div className="vc-controls">
          <div className="vc-cue">{sample.glosses.map((g,i) => <span key={i}>{g}</span>)}</div>
          <button className="vc-stop" onClick={toggle}><SquareIcon size={20} />Kết thúc ký</button>
        </div>
      </> :
      <Player
        key={sample.id + '-' + String(comparing) + '-' + (snap?.session_id ?? '')}
        slots={slots}
        comparing={comparing}
        recordedVideo={recordedVideo}
        action={<>
          <button className="vc-start" onClick={toggle}><CameraIcon size={22} />{comparing ? 'Ký lại' : 'Bắt đầu ký'}</button>
        </>}
      />}
  </main>;
}
