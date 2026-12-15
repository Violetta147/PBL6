'use client';

import { useEffect, useRef, useState } from 'react';
import { WebAudioRecorder } from '../utils/audioRecorder';
import { companionRequest } from '../lib/companion';
import { MicIcon, SquareIcon } from './Icons';

type Props = {
  token: string;
  maxSeconds: number;
  send: (body: { text: string }) => Promise<boolean>;
};

export function PhoneRecorder({ token, maxSeconds, send }: Props) {
  const [phase, setPhase] = useState<'idle' | 'asking' | 'recording' | 'waiting' | 'sending'>('idle');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [seconds, setSeconds] = useState(0);
  const current = useRef<{ recorder: WebAudioRecorder; controller: AbortController } | null>(null);

  function cancel() {
    const attempt = current.current;
    current.current = null;
    attempt?.controller.abort();
    attempt?.recorder.cancelRecording();
    setPhase('idle');
  }

  useEffect(() => {
    const hide = () => { if (document.hidden && current.current) cancel(); };
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      cancel();
    };
  }, [token]);

  async function start() {
    if (current.current) return;
    setError('');
    setPhase('asking');
    const attempt = { recorder: new WebAudioRecorder(), controller: new AbortController() };
    current.current = attempt;
    try {
      await attempt.recorder.startRecording(undefined, () => {
        if (current.current !== attempt) return;
        cancel();
        setError('Micro đã ngắt kết nối. Hãy thu lại.');
      });
      if (attempt !== current.current) return attempt.recorder.cancelRecording();
      setSeconds(0);
      setPhase('recording');
    } catch {
      attempt.recorder.cancelRecording();
      if (attempt !== current.current) return;
      cancel();
      setError('Không mở được micro. Hãy kiểm tra quyền thu âm trên điện thoại.');
    }
  }

  async function stop() {
    const attempt = current.current;
    if (!attempt?.recorder.recording) return;
    setPhase('waiting');
    try {
      const { blob, hasAudio } = attempt.recorder.stopRecording();
      if (!hasAudio) throw new Error('Chưa thu được âm thanh. Hãy thử lại.');
      const form = new FormData();
      form.append('file', blob, 'phone.wav');
      const result = await companionRequest<{text: string}>('audio', token, form, -1, attempt.controller.signal);
      if (attempt !== current.current) return;
      if (!result.text.trim()) throw new Error('Chưa nghe rõ. Hãy nói lại.');
      setText(result.text);
    } catch (e) {
      if (attempt === current.current) setError(e instanceof Error && !(e instanceof TypeError) ? e.message : 'Không gửi được âm thanh.');
    } finally {
      if (attempt === current.current) cancel();
    }
  }

  useEffect(() => {
    if (phase !== 'recording') return;
    const started = Date.now();
    const interval = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 250);
    const limit = setTimeout(stop, maxSeconds * 1000);
    return () => { clearInterval(interval); clearTimeout(limit); };
  }, [phase, maxSeconds]);

  const recording = phase === 'recording';
  const button = 'min-h-12 rounded-2xl px-4 font-semibold';
  return <div className="space-y-2">
    {error && <p role="alert" className="text-red-800">{error}</p>}
    {text || phase === 'sending' ? <>
      <textarea aria-label="Sửa lời nói" value={text} onChange={e => setText(e.target.value)} disabled={phase === 'sending'}
        className="w-full rounded-xl border border-teal-700 p-3 text-xl" rows={3}/>
      <div className="flex justify-between">
        <button className={button} disabled={phase === 'sending'} onClick={() => setText('')}>Bỏ bản nháp</button>
        <button className={button + ' bg-teal-700 text-white'} disabled={!text.trim() || phase === 'sending'}
          onClick={async () => {
            setPhase('sending');
            if (await send({ text })) setText('');
            setPhase('idle');
          }}>Gửi tin nhắn</button>
      </div>
    </> : <>
      <div className="flex gap-2">
        {phase !== 'idle' && <button className={button} onClick={cancel}>Hủy</button>}
        <button data-testid="mic-button" disabled={!recording && phase !== 'idle'} onClick={recording ? stop : start}
          className={button + ' flex flex-1 items-center justify-center gap-2 text-white ' + (recording ? 'bg-red-700' : 'bg-teal-700')}>
          {recording ? <SquareIcon/> : <MicIcon/>}
          {recording ? 'Dừng thu · ' + seconds + ' giây' : phase === 'waiting' ? 'Đang nhận dạng…' : phase === 'asking' ? 'Chờ cấp quyền…' : 'Chạm để nói'}
        </button>
      </div>
      <p className="text-center text-xs text-slate-600">Khi dừng thu, âm thanh được gửi tới Deepgram qua thiết bị chính. Bạn có thể sửa lời nói trước khi gửi.</p>
    </>}
  </div>;
}
