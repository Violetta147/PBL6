'use client';

import React, { useState } from 'react';
import type { Message } from '../contracts';
import { draftWarningText } from '../lib/signTranslation';
import { VolumeIcon } from './Icons';
import { canReplaySign } from '../lib/signPlaybackQueue';
import { speakSentence } from '../lib/slrTts';

interface MessageCardProps {
  message: Message;
  compact?: boolean;
  hideSpeakButton?: boolean;
  hideTranslationStatus?: boolean;
  textToSign?: boolean;
  onReplaySign?: (message: Message) => void;
}

export function MessageText({ message }: MessageCardProps) {
  if (message.signSentence || !message.signGlosses?.length) return <>{message.text}</>;
  return <>{message.signGlosses.map((gloss, index) => (
    <React.Fragment key={`${gloss.utteranceId}:${gloss.segmentId}:${index}`}>
      {index > 0 && ' '}
      {gloss.status === 'unconfirmed' ? (
        <span
          className="rounded bg-orange-100 font-semibold text-orange-900"
          aria-label={`${gloss.label}, từ chưa rõ`}
        >
          {gloss.label}
        </span>
      ) : gloss.label}
    </React.Fragment>
  ))}</>;
}

export function TranslationStatus({ message }: MessageCardProps) {
  const turn = message.signTurn;
  if (!turn || turn.status === 'literal') return null;
  const pending = turn.status === 'pending';
  const note = pending ? 'Đang dịch…'
    : turn.status === 'abstain' ? 'ViT5 không dịch được · Dùng quy tắc'
    : turn.status === 'unavailable' ? 'ViT5 không khả dụng · Dùng quy tắc' : '';
  if (!note && !turn.warnings?.length) return null;
  return <div role="status" data-testid="translation-status"
    className={`mt-1 text-sm font-medium ${pending ? 'text-teal-800' : 'text-amber-900'}`}>
    {pending && <span aria-hidden="true" className="mr-2 inline-block size-3 rounded-full border-2 border-teal-700 border-t-transparent motion-safe:animate-spin"/>}
    {note}
    {turn.warnings?.map(w => <p key={w}>{draftWarningText[w]}</p>)}
  </div>;
}

export function MessageCard({ message, compact, hideSpeakButton, hideTranslationStatus, textToSign, onReplaySign }: MessageCardProps) {
  const [readStatus, setReadStatus] = useState('');
  const voice = message.sources.includes('voice');
  const label = voice ? 'Giọng nói' : message.sources.includes('sign') ? 'Ký hiệu' : 'Văn bản';
  return (
    <article
      className={`w-fit max-w-[88%] rounded-3xl px-4 py-2 shadow-sm ${voice
        ? 'mr-auto rounded-bl-md bg-white ring-1 ring-slate-200'
        : 'ml-auto rounded-br-md bg-teal-100 text-teal-950'}`}
      data-testid="message-card"
      data-message-id={message.id}
    >
      <div className="text-xs font-semibold text-slate-600">{label} · {new Date(message.createdAt).toLocaleTimeString('vi-VN', {hour:'2-digit', minute:'2-digit'})}</div>
      <div className="flex items-center gap-2">
        <p data-testid="message-text" className={`min-w-0 whitespace-pre-wrap break-words leading-snug ${compact ? "text-[19px]" : "text-[24px]"}`}>
          <MessageText message={message} />
        </p>
        {textToSign && onReplaySign && canReplaySign(message) && <button type="button" aria-label="Xem lại ký hiệu" title="Xem lại ký hiệu"
          onClick={() => onReplaySign(message)} className="size-11 shrink-0 rounded-full text-xl hover:bg-teal-100">▶</button>}
        {!hideSpeakButton && (
          <button type="button" data-testid="message-read-button" aria-label="Đọc tin nhắn"
            onClick={() => speakSentence(message.text, setReadStatus)}
            className="flex size-11 shrink-0 items-center justify-center rounded-full text-slate-700 hover:bg-white/60">
            <VolumeIcon size={21} />
          </button>
        )}
      </div>
      {textToSign && message.textToSign?.status === 'text_only' && <span className="text-xs text-slate-700">⚠ Tin chỉ có văn bản</span>}
      {!hideTranslationStatus && <TranslationStatus message={message}/>}
      {readStatus && <p aria-live="polite" className="mt-1 text-[13px] text-[#4F5D6B]">{readStatus}</p>}
    </article>
  );
}
