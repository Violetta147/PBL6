'use client';

import React, { useState } from 'react';
import type { Message } from '../contracts';
import { VolumeIcon } from './Icons';
import { speakSentence } from '../lib/slrTts';

interface MessageCardProps {
  message: Message;
  compact?: boolean;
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

export function MessageCard({ message, compact }: MessageCardProps) {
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
        <button type="button" data-testid="message-read-button" aria-label="Đọc tin nhắn"
          onClick={() => speakSentence(message.text, setReadStatus)}
          className="flex size-11 shrink-0 items-center justify-center rounded-full text-slate-700 hover:bg-white/60">
          <VolumeIcon size={21} />
        </button>
      </div>
      {readStatus && <p aria-live="polite" className="mt-1 text-[13px] text-[#4F5D6B]">{readStatus}</p>}
    </article>
  );
}
