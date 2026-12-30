'use client';

import { useEffect, useRef, useState } from 'react';
import { WebAudioRecorder } from '../utils/audioRecorder';
import type { Decision, Preflight } from '../lib/textToSign';
import { companionRequest, CompanionRequestError } from '../lib/companion';
import { MicIcon, SquareIcon } from './Icons';

type Props = {
  token: string;
  maxSeconds: number;
  send: (body: { text: string }, reportError?: boolean) => Promise<boolean>;
  textToSign: boolean;
  canRecord: boolean;
};

export function PhoneRecorder({ token, maxSeconds, send, textToSign, canRecord }: Props) {
  const [phase, setPhase] = useState<'idle' | 'asking' | 'recording' | 'waiting' | 'sending'>('idle');
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const [plan, setPlan] = useState<Preflight>();
  const pending = useRef<{ text: string; ticket: string; requestId: string; mode: string } | null>(null);
  const sending = useRef(false);
  const [error, setError] = useState('');
  const [seconds, setSeconds] = useState(0);
  const current = useRef<{ recorder: WebAudioRecorder; controller: AbortController } | null>(null);

  function updateText(next: string) {
    setText(next);
    setPlan(undefined);
    pending.current = null;
    setError('');
  }

  async function submit(choice?: Decision, textOnly = false) {
    if (sending.current || !text.trim()) return;
    sending.current = true;
    setPhase('sending');
    setError('');
    try {
      if (!textToSign && !pending.current) {
        if (await send({ text })) updateText('');
        return;
      }
      let payload = pending.current;
      if (!payload || choice || (textOnly && payload.mode !== 'text_only')) {
        const result = textOnly && plan ? plan : await companionRequest<Preflight>('sign-preflight', token,
          { text, ticket: plan?.ticket, choice });
        setPlan(result);
        if (result.status !== 'ready' && !textOnly) return;
        payload = { text, ticket: result.ticket, requestId: crypto.randomUUID(), mode: textOnly ? 'text_only' : 'ready' };
        pending.current = payload;
      }
      if (await send(payload, true)) { updateText(''); setTyping(false); }
    } catch (e) {
      if (e instanceof CompanionRequestError && e.code !== 'busy' && [400, 409].includes(e.status)) {
        pending.current = null;
        setPlan(undefined);
      }
      setError(e instanceof CompanionRequestError ? e.message : 'Chưa xác nhận được tin đã gửi. Hãy thử lại.');
    } finally {
      setPhase('idle');
      sending.current = false;
    }
  }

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
      updateText(result.text);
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
    {text || typing || phase === 'sending' ? <>
      <textarea aria-label={typing ? 'Nhập tin nhắn' : 'Sửa lời nói'} autoFocus={typing} value={text} onChange={e => updateText(e.target.value)} maxLength={textToSign ? 4000 : undefined} disabled={phase === 'sending'}
        className="w-full rounded-xl border border-teal-700 p-3 text-xl" rows={3}/>
      {textToSign && plan && plan.status !== 'ready' && <div role="status" className="max-h-[32dvh] space-y-2 overflow-auto rounded-xl bg-amber-50 p-3 text-amber-950">
        {plan.issues.map((issue, index) => <div key={index}>
          <p><strong>{issue.surface}</strong> · {issue.reason}</p>
          {plan.status === 'needs_resolution' && issue.options?.map(option => <button type="button" key={option.value}
            disabled={phase === 'sending'} className={button + ' my-1 mr-1 border border-amber-400 bg-white'}
            onClick={() => void submit({ start: issue.start, end: issue.end, value: option.value })}>{option.label}</button>)}
        </div>)}
        <button type="button" disabled={phase === 'sending'} className={button + ' border border-amber-700'}
          onClick={() => void submit(undefined, true)}>Xác nhận chỉ gửi chữ</button>
      </div>}
      <div className="flex justify-between">
        <button className={button} disabled={phase === 'sending'} onClick={() => { updateText(''); setTyping(false); }}>Bỏ bản nháp</button>
        <button className={button + ' bg-teal-700 text-white'} disabled={!text.trim() || phase === 'sending'}
          onClick={() => void submit()}>{pending.current ? 'Thử gửi lại' : 'Gửi tin nhắn'}</button>
      </div>
    </> : <>
      {textToSign && phase === 'idle' && <button type="button" className={button + ' border border-teal-700'} onClick={() => setTyping(true)}>Nhập tin nhắn</button>}
      {canRecord && <><div className="flex gap-2">
        {phase !== 'idle' && <button className={button} onClick={cancel}>Hủy</button>}
        <button data-testid="mic-button" disabled={!recording && phase !== 'idle'} onClick={recording ? stop : start}
          className={button + ' flex flex-1 items-center justify-center gap-2 text-white ' + (recording ? 'bg-red-700' : 'bg-teal-700')}>
          {recording ? <SquareIcon/> : <MicIcon/>}
          {recording ? 'Dừng thu · ' + seconds + ' giây' : phase === 'waiting' ? 'Đang nhận dạng…' : phase === 'asking' ? 'Chờ cấp quyền…' : 'Chạm để nói'}
        </button>
      </div>
      <p className="text-center text-xs text-slate-600">Khi dừng thu, âm thanh được gửi tới Deepgram qua thiết bị chính. Bạn có thể sửa lời nói trước khi gửi.</p></>}
    </>}
  </div>;
}
