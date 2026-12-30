'use client';

import React, { useEffect, useRef } from 'react';
import type { Message } from '../contracts';
import { MessageCard } from './MessageCard';

interface ConversationAreaProps {
  messages: Message[];
  className?: string;
  signing?: boolean;
  textToSign?: boolean;
  onReplaySign?: (message: Message) => void;
}

export function ConversationArea({ messages, signing, textToSign, onReplaySign, className = '' }: ConversationAreaProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const thread = useRef<string | undefined>(undefined);

  useEffect(() => {
    // Auto-scroll when new messages arrive or when switching conversation
    if (messages[0]?.conversationId !== thread.current) follow.current = true;
    if (follow.current && messages.length > 0) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
    thread.current = messages[0]?.conversationId;
  }, [messages]);

  return (
    <section
      onScroll={e => {
        const area = e.currentTarget;
        follow.current = area.scrollHeight - area.scrollTop - area.clientHeight < 60;
      }}
      aria-label="Vùng hội thoại"
      className={`flex min-h-0 flex-1 flex-col space-y-4 overflow-y-auto overscroll-contain px-3 py-3 sm:px-5 min-[900px]:landscape:px-8 min-[900px]:landscape:py-6 ${className}`}
      data-testid="conversation-area"
    >
      {messages.length === 0 ? signing ? null : (
        <div className="m-auto max-w-sm py-4 text-center text-slate-600">
          <h1 className="mb-2 text-2xl font-semibold text-slate-900">Bắt đầu hội thoại</h1>
          <p className="text-lg">Ký hoặc nhập tin nhắn tại đây. Ghép điện thoại để trả lời bằng giọng nói.</p>
        </div>
      ) : (
        <div className="mt-auto flex flex-col space-y-3">
          {messages.map((msg) => (
            <MessageCard key={msg.id} message={msg} hideSpeakButton textToSign={textToSign} onReplaySign={onReplaySign} />
          ))}
          <div ref={bottomRef} aria-hidden="true" className="h-1" />
        </div>
      )}
    </section>
  );
}
