'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import lexicon from '../../src/lib/glossLexicon07b.json';
import { type Slot, status } from './alignment';
import { ArrowLeftIcon } from '../../src/components/Icons';

const ids = new Map(Object.entries(lexicon).map(([id, item]) => [item.label, id]));
const sides = ['expected', 'predicted'] as const;
type Side = typeof sides[number];
type RecordedVideoProp = { status: 'pending' | 'ready' | 'error'; url?: string } | null;

function clipBounds(v: HTMLVideoElement, trim: number) {
  const rawStart = Number(v.dataset.start);
  const rawEnd = Number(v.dataset.end);
  if (v.dataset.start !== undefined && v.dataset.end !== undefined &&
      Number.isFinite(rawStart) && Number.isFinite(rawEnd) && rawEnd > rawStart) {
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : rawEnd;
    const start = Math.max(0, Math.min(rawStart, Math.max(0, dur - 0.05)));
    const end = Math.max(start + 0.05, Math.min(rawEnd, dur));
    return { start, end, span: end - start };
  }
  const t = v.duration > 2 * trim + 0.05 ? trim : 0;
  const start = t;
  const end = Math.max(start + 0.05, v.duration - t);
  return { start, end, span: end - start };
}

function RecordedVideo({ url, label, segment, onFailed }: {
  url: string;
  label?: string;
  segment?: { start: number; end: number };
  onFailed: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const failedRef = useRef(onFailed);
  failedRef.current = onFailed;
  const active = Boolean(label && segment);

  useEffect(() => {
    const controller = new AbortController();
    const el = video.current!;
    let objectUrl = '';
    const timer = setTimeout(() => controller.abort(), 15000);
    void fetch(url, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error();
        const blob = await response.blob();
        if (!controller.signal.aborted) el.src = objectUrl = URL.createObjectURL(blob);
      }).catch(() => {
        if (!controller.signal.aborted) failedRef.current();
      }).finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      controller.abort();
      el.removeAttribute('src');
      el.load();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);

  useEffect(() => {
    if (!active) video.current?.pause();
  }, [active]);

  return <video
    ref={video}
    muted
    playsInline
    preload="auto"
    aria-label={label ?? 'Video vừa ký'}
    aria-hidden={!active}
    data-current={active}
    data-offset={0}
    data-start={segment?.start}
    data-end={segment?.end}
    onError={onFailed}
  />;
}

// Preload the next pair into the same DOM nodes that will play it.
function Clip({ label, offset }: { label: string; offset: number }) {
  const active = offset === 0;
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const el = video.current!;
    let url = '';
    const timer = setTimeout(() => controller.abort(), 12000);
    void fetch('/video-comparison/clip?id=' + ids.get(label), { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error();
        const blob = await response.blob();
        if (!controller.signal.aborted) el.src = url = URL.createObjectURL(blob);
      }).catch(() => setFailed(true)).finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      controller.abort();
      el.removeAttribute('src');
      el.load();
      if (url) URL.revokeObjectURL(url);
    };
  }, [label]);
  if (failed) return active ? <span role="alert">Thiếu video “{label}”<br />Kiểm tra thư viện VSL400</span> : null;
  return <video ref={video} muted playsInline preload="auto" aria-label={label}
    aria-hidden={!active} data-current={active} data-offset={offset} onError={() => setFailed(true)} />;
}

export function Player({ slots, comparing, recordedVideo = null, action }: {
  slots: Slot[]; comparing: boolean; recordedVideo?: RecordedVideoProp; action: React.ReactNode;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState(0);
  const [realVideoFailed, setRealVideoFailed] = useState(false);
  const position = useRef(0);
  const single = useRef(false);
  const slot = slots[index];
  const result = status(slot);
  const hasSegments = slots.some(s => s.segment);
  const useRealVideo = comparing && recordedVideo?.status === 'ready' && !!recordedVideo.url && !realVideoFailed && hasSegments;
  const awaitingRealVideo = comparing && recordedVideo?.status === 'pending' && hasSegments;
  // Only trim one 25 Hz frame at each seam. Single-sign inspection retains every frame.
  const trim = single.current ? 0 : 0.04;
  const ended = progress >= 1 && !playing;

  useEffect(() => {
    setRealVideoFailed(false);
  }, [recordedVideo?.url]);

  const handleRealVideoFailed = useCallback(() => setRealVideoFailed(true), []);

  function select(i: number, onlyOne: boolean, fraction = 0, play = true) {
    single.current = onlyOne;
    position.current = fraction;
    setProgress(fraction);
    setIndex(i);
    setPlaying(play);
    if (i === index) {
      stage.current?.querySelectorAll<HTMLVideoElement>('video[data-current=true]').forEach(v => {
        if (v.readyState >= 2) {
          const b = clipBounds(v, single.current ? 0 : 0.04);
          v.currentTime = Math.min(b.end - 0.001, b.start + fraction * b.span);
        }
      });
    }
  }

  useEffect(() => {
    timeline.current?.children[index]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [index]);

  useEffect(() => {
    let raf = 0, last = 0, painted = 0, cancelled = false;
    const root = stage.current!;
    let videos: HTMLVideoElement[] = [];
    function run() {
      videos = Array.from(root.querySelectorAll<HTMLVideoElement>('video[data-current=true]'));
      if (videos.some(v => v.readyState < 2)) {
        setLoading(true);
        raf = requestAnimationFrame(run);
        return;
      }
      setLoading(false);
      // Match relative time within each pair. The longer clip sets the duration.
      const bounds = new Map(videos.map(v => [v, clipBounds(v, trim)]));
      const duration = videos.length ? Math.max(...videos.map(v => bounds.get(v)!.span)) : 1.5;
      for (const v of videos) {
        const b = bounds.get(v)!;
        const target = Math.min(b.start + position.current * b.span, b.end - 0.001);
        if (Math.abs(v.currentTime - target) > 0.03) v.currentTime = target;
        v.playbackRate = Math.min(16, Math.max(0.0625, speed * b.span / duration));
      }
      if (!playing) return;
      const tick = (now: number) => {
        const stalled = videos.some(v => !v.ended && v.readyState < 2);
        if (!stalled && last) position.current += Math.min(now - last, 100) * speed / (duration * 1000);
        last = now;
        const p = Math.min(1, position.current);
        for (const v of videos) {
          const b = bounds.get(v)!;
          const target = Math.min(b.end - 0.001, b.start + p * b.span);
          if (v.currentTime >= b.end - 0.01) {
            if (!v.paused) v.pause();
          } else if (!v.ended && !v.seeking && Math.abs(v.currentTime - target) > 0.085) {
            v.currentTime = target;
          }
        }
        if (p === 1 || now - painted >= 50) {
          painted = now;
          setProgress(p);
        }
        if (p < 1) raf = requestAnimationFrame(tick);
        else if (single.current || index === slots.length - 1) setPlaying(false);
        else select(index + 1, false);
      };
      Promise.all(videos.map(v => v.play())).then(() => {
        if (!cancelled) raf = requestAnimationFrame(tick);
      }).catch(() => { if (!cancelled) setPlaying(false); });
    }
    run();
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      videos.forEach(v => v.pause());
    };
  }, [index, speed, playing, slots.length, trim, recordedVideo?.status, recordedVideo?.url, realVideoFailed]);

  function pane(side: Side) {
    const label = slot[side];
    const isReal = side === 'predicted' && useRealVideo;
    const isAwaitingReal = side === 'predicted' && awaitingRealVideo;
    return <div className="vc-pane" key={side}>
      <div className="vc-film">
        {isReal ? (
          <RecordedVideo
            url={recordedVideo!.url!}
            label={label}
            segment={slot.segment}
            onFailed={handleRealVideoFailed}
          />
        ) : !isAwaitingReal && [-1, 0, 1].map(offset => {
          const item = slots[index + offset]?.[side];
          if (!item || (offset < 0 && (!label || single.current))) return null;
          return <Clip key={index + offset} label={item} offset={offset} />;
        })}
        {!label && <span>{side === 'expected' ? 'Ngoài câu mẫu' : 'Không có kết quả'}</span>}
        {isAwaitingReal && label && <div className="vc-loading" role="status">Đang xuất video vừa ký…</div>}
        {!isAwaitingReal && loading && label && (!isReal || slot.segment) && <div className="vc-loading" role="status">Đang tải video…</div>}
      </div>
      <div className="vc-caption">
        <span>{side === 'expected' ? 'Mẫu VSL400' : (isReal || isAwaitingReal) ? 'Video vừa ký' : 'Dự đoán của mô hình'}</span>
        <strong>{label ?? '—'}</strong>
        {comparing && side === 'predicted' && <b data-match={result === 'Khớp'}>{result}</b>}
      </div>
    </div>;
  }

  return <>
    <div ref={stage} className={'vc-stage' + (comparing ? ' vc-pair' : '')}>
      {pane('expected')}
      {comparing && pane('predicted')}
    </div>
    <div className="vc-rail" ref={timeline} aria-label="Chuỗi ký hiệu">
      {slots.map((s, i) => <div className="vc-slot" key={i} data-gap={comparing && (!s.expected || !s.predicted) ? true : undefined} aria-current={index === i ? 'step' : undefined}>
        <button onClick={() => select(i, true)} aria-label={'Phát riêng ' + (s.expected ?? s.predicted)} aria-describedby={comparing ? 'diff-' + i : undefined}>
          <span>{s.expected ?? s.predicted}</span>
          {comparing && <small id={'diff-' + i} data-match={status(s) === 'Khớp'}>{status(s)}{s.predicted && s.expected && s.expected !== s.predicted ? ' · ' + s.predicted : ''}</small>}
        </button>
      </div>)}
    </div>
    <input className="vc-scrubber" type="range" min="0" max={slots.length * 1000}
      step="1" list="vc-gloss-boundaries" aria-label="Tua cả câu"
      aria-valuetext={`Đoạn ${index + 1}/${slots.length} · ${slot.expected ?? slot.predicted} · ${Math.round(progress * 100)}%`}
      value={index * 1000 + Math.round(progress * 1000)}
      onChange={event => {
        const value = event.target.valueAsNumber / 1000;
        const target = Math.min(Math.floor(value), slots.length - 1);
        select(target, target === index && single.current, value - target, false);
      }}
      onKeyDown={event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' &&
            event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        const forward = event.key === 'ArrowRight' || event.key === 'ArrowUp';
        const value = Math.max(0, Math.min(slots.length, index + progress + (forward ? 0.05 : -0.05)));
        const target = Math.min(Math.floor(value), slots.length - 1);
        select(target, target === index && single.current, value - target, false);
      }} />
    <datalist id="vc-gloss-boundaries">
      {slots.slice(1).map((_, i) => <option key={i} value={(i + 1) * 1000} />)}
    </datalist>
    <div className="vc-controls">
      <button aria-label="Ký hiệu trước" disabled={!index} onClick={() => select(index - 1, true)}><ArrowLeftIcon /></button>
      <button className="vc-play" onClick={() => {
        if (ended) select(single.current ? index : 0, single.current);
        else setPlaying(!playing);
      }}>{playing ? 'Tạm dừng' : ended ? 'Phát lại' : 'Tiếp tục'}</button>
      <button aria-label="Ký hiệu sau" disabled={index === slots.length - 1} onClick={() => select(index + 1, true)}><ArrowLeftIcon className="rotate-180" /></button>
      <button className="vc-full" onClick={() => select(0, false)}>Phát cả câu</button>
      <button className="vc-speed" aria-label={'Tốc độ ' + speed + ' lần'} onClick={() => setSpeed(speed === 1 ? 0.5 : speed === 0.5 ? 0.25 : 1)}>{speed}×</button>
      {action}
    </div>
  </>;
}
