'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeftIcon, CameraIcon, SquareIcon } from '../../src/components/Icons';
import { fetchSlrState, signingIndicator, type SlrSnapshot } from '../../src/lib/slrClient';
import { loadSlrSettings, resolveSlrBaseUrl } from '../../src/lib/slrSettings';
import { align, status } from './alignment';
import { Player } from './Player';
import samples from './samples.json';
import './comparison.css';

type Snapshot = SlrSnapshot & { comparison?: boolean; incomplete_events?: {reason: string}[] };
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
  const [prediction, setPrediction] = useState<string[] | null>(null);
  const [active, setActive] = useState<Session | null>(null);
  const [snap, setSnap] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [previewFailed, setPreviewFailed] = useState(false);
  const current = useRef<Session | null>(null);
  const sample = samples[choice];
  const comparing = prediction !== null;
  const slots = align(sample.glosses, prediction ?? []);
  const difference = (prediction?.length ?? 0) - sample.glosses.length;
  const matches = slots.filter(s => status(s) === 'Khớp').length;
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

  function choose(n: number) {
    setChoice(n % samples.length);
    setPrediction(null);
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
      } else {
        const final = await post(stopUrl(active));
        if (final.session_id !== active.id || !final.comparison || final.running || final.draining) {
          throw Error('Không nhận được kết quả của lượt ký này.');
        }
        current.current = null;
        setActive(null);
        setSnap(final);
        setPrediction(final.glosses.map(g => g.raw.top1_label));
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
      <Player key={sample.id + comparing} slots={slots} comparing={comparing} action={<>
        {comparing && <div className="vc-summary" role="status">
          <div>
            <span>Mẫu {sample.glosses.length} · Máy {prediction.length}</span>
            <small>{prediction.length ? matches + '/' + slots.length + ' vị trí khớp' : 'Chưa nhận được ký hiệu'}</small>
          </div>
          {difference !== 0 && <b>{difference < 0 ? 'Thiếu' : 'Thừa'} {Math.abs(difference)}</b>}
        </div>}
        <button className="vc-start" onClick={toggle}><CameraIcon size={22} />{comparing ? 'Ký lại' : 'Bắt đầu ký'}</button>
      </>} />}
  </main>;
}
