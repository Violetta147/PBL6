'use client';

import { useState, useRef } from 'react';
import { CameraIcon, KeyboardIcon, SendIcon } from './Icons';

interface ComposerProps {
  draft: string;
  onDraftChange: (value: string) => void;
  onSendMessage: (text: string, sources: ['keyboard']) => Promise<boolean>;
  isOskOpen: boolean;
  onRequestOsk: (visible: boolean) => void;
  connected: boolean;
  busy: boolean;
  onSign: () => void;
}

export function Composer({ draft, onDraftChange, onSendMessage, isOskOpen, onRequestOsk, connected, busy, onSign }: ComposerProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function send() {
    if (sending || !draft.trim()) return;
    setSending(true);
    const ok = await onSendMessage(draft.trim(), ['keyboard']);
    setFailed(!ok);
    if (ok) onDraftChange('');
    setSending(false);
  }

  return <footer data-testid="composer" className="shrink-0 border-t border-slate-200 bg-white p-3 sm:px-5">
    {failed && <p role="alert" data-testid="composer-error-notice" className="mb-2 text-red-700">Không gửi được. Hãy thử lại.</p>}
    <div className="flex items-center gap-2">
      <button type="button" data-testid="slr-toggle-button" onClick={onSign} disabled={busy || !connected || sending}
        aria-label="Bắt đầu nhận dạng ký hiệu" className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-2xl bg-teal-700 px-3 font-semibold text-white disabled:bg-slate-500">
        <CameraIcon size={22}/><span className="hidden sm:inline">Bắt đầu ký</span>
      </button>
      <div className="flex min-w-0 flex-1 items-center rounded-2xl border border-slate-300 bg-slate-50 focus-within:border-teal-700">
        <button type="button" data-testid="osk-button" aria-label={isOskOpen ? 'Ẩn bàn phím ảo' : 'Hiện bàn phím ảo'}
          aria-pressed={isOskOpen} className="grid size-12 shrink-0 place-items-center text-slate-600"
          onMouseDown={e => e.preventDefault()} onClick={() => {
            if (isOskOpen) input.current?.blur(); else input.current?.focus();
            onRequestOsk(!isOskOpen);
          }}><KeyboardIcon size={23}/></button>
        <textarea ref={input} data-testid="composer-textarea" rows={1} aria-label="Vùng soạn tin nhắn"
          className="min-w-0 flex-1 resize-none py-2 pr-2 text-[19px] leading-7 focus-visible:outline-none"
          placeholder="Nhập tin nhắn…" value={draft} disabled={sending}
          onClick={() => onRequestOsk(true)} onChange={e => { setFailed(false); onDraftChange(e.target.value); }}/>
      </div>
      <button type="button" data-testid="send-button" aria-label="Gửi tin nhắn" disabled={sending || !draft.trim()}
        onClick={send} className="flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-teal-700 px-3 font-semibold text-white disabled:bg-slate-200 disabled:text-slate-500">
        <SendIcon size={22}/><span className="hidden sm:inline">Gửi</span>
      </button>
    </div>
    {!connected && <p role="status" className="mt-1 text-sm text-slate-600">Đang kết nối lại với máy nhận dạng ký hiệu…</p>}
  </footer>;
}
