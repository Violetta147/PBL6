import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { Conversation, Message } from '../contracts';
import { toLiveGlossItem, type LiveGlossItem } from '../components/LiveSigningCard';
import { companionRequest, type useCompanion } from './companion';
import { MIN_GLOSSES_FOR_TRANSLATION } from './signTranslation';
import type { C1LexicalSummary, SlrGlossRecord, SlrSnapshot, SlrUtteranceRecord } from './slrClient';
import { speakSentence } from './slrTts';

type Queued = { session: string; message: Message; c1?: (C1LexicalSummary | null)[] };
type Saved = { conversation: Conversation; message: Message; created: boolean };
type Options = {
  conversation: Conversation | null;
  conversationRef: RefObject<Conversation | null>;
  setConversation: Dispatch<SetStateAction<Conversation | null>>;
  messages: Message[];
  setMessages: Dispatch<SetStateAction<Message[]>>;
  phone: ReturnType<typeof useCompanion>;
  autoSpeak: boolean;
  onFirstMessage: (id: string) => void;
};
const cache = 'pbl6.sign.automatic.v1';

export function useSignTurns(options: Options) {
  const { messages, conversation, phone, conversationRef, setMessages, setConversation } = options;
  const current = useRef(options);
  current.current = options;
  const session = useRef<string | null>(null);
  const closed = useRef(new Set<string>());
  const [live, setLive] = useState<LiveGlossItem[]>([]);
  const [outbox, setOutbox] = useState<Queued[]>([]);
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState('');
  const [retry, setRetry] = useState(0);
  const speaking = useRef(new Set<string>());
  const translating = useRef(new Set<string>());

  useEffect(() => {
    let disposed = false;
    async function restore() {
      try {
        const saved = JSON.parse(localStorage.getItem(cache) || 'null');
        if (!saved || !Array.isArray(saved.closed) || !Array.isArray(saved.outbox)) return;
        session.current = saved.session;
        closed.current = new Set(saved.closed);
        setOutbox(saved.outbox);
        if (saved.conversationId) {
          const response = await fetch('/api/conversations/' + encodeURIComponent(saved.conversationId));
          if (response.ok) {
            const data = await response.json();
            if (!disposed && !conversationRef.current) {
              conversationRef.current = data.conversation;
              setConversation(data.conversation);
              setMessages(data.messages);
            }
          }
        }
      } catch { /* The server snapshot restores current recognition. */ }
      finally { if (!disposed) setReady(true); }
    }
    void restore();
    return () => { disposed = true; };
  }, [conversationRef, setConversation, setMessages]);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(cache, JSON.stringify({ session: session.current, closed: [...closed.current],
        outbox, conversationId: conversation?.id }));
    } catch { /* Keep the in-memory queue when browser storage is unavailable. */ }
  }, [ready, outbox, live, conversation?.id]);

  const start = useCallback((id: string | null) => {
    if (id === session.current) return;
    session.current = id;
    closed.current.clear();
    setLive([]);
  }, []);

  const recognize = useCallback((record: SlrGlossRecord) => {
    if (closed.current.has(record.utterance_id)) return;
    const item = toLiveGlossItem(record);
    setLive(prev => prev.some(g => g.segmentId === item.segmentId) ? prev : [...prev, item]);
  }, []);

  const close = useCallback((turn: SlrUtteranceRecord) => {
    const id = session.current;
    if (!id || closed.current.has(turn.utterance_id) || !turn.segments?.length) return;
    closed.current.add(turn.utterance_id);
    const items = turn.segments.map(toLiveGlossItem);
    const key = id + ':' + turn.utterance_id;
    const message: Message = {
      id: key, createdAt: new Date().toISOString(), conversationId: conversationRef.current?.id ?? '',
      sources: ['sign'], text: items.map(g => g.label).join(' '), signGlosses: items,
      signTurn: { key, status: items.length < MIN_GLOSSES_FOR_TRANSLATION ? 'literal' : 'pending' },
    };
    setLive(prev => prev.filter(g => g.utteranceId !== turn.utterance_id));
    const c1 = turn.segments.map(segment => segment.raw.c1_lexical_v1 ?? null);
    setOutbox(prev => [...prev, { session: id, message, c1: c1.length > 1 && c1.every(Boolean) ? c1 : undefined }]);
  }, [conversationRef]);

  const snapshot = useCallback((snap: SlrSnapshot) => {
    const sameSession = session.current === snap.session_id;
    start(snap.session_id);
    for (const turn of snap.utterances ?? []) {
      // A fresh kiosk must never publish the server's old session history.
      if (!sameSession) closed.current.add(turn.utterance_id);
      else close(turn);
    }
    const remaining = (snap.glosses ?? []).filter(g => !closed.current.has(g.utterance_id));
    setLive(remaining.map(toLiveGlossItem));
  }, [start, close]);

  // Serialize only the tiny local saves so consecutive first turns share one conversation.
  const head = outbox[0];
  useEffect(() => {
    if (!ready || !head || phone.connecting) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const id = conversationRef.current?.id ?? null;
    void companionRequest<Saved>('turn', phone.token, {
      session: head.session, conversationId: id, glosses: head.message.signGlosses, c1: head.c1,
    }).then(({ conversation: thread, message, created }) => {
      if (disposed) return;
      setProblem('');
      if (!conversationRef.current || conversationRef.current.id === thread.id) {
        conversationRef.current = thread;
        setConversation(thread);
        setMessages(prev => prev.some(m => m.id === message.id) ? prev : [...prev, message]);
        if (created && current.current.autoSpeak) speaking.current.add(message.id);
        if (!id && !phone.token && created) current.current.onFirstMessage(thread.id);
      }
      setOutbox(prev => prev.filter(q => q !== head));
    }).catch(() => {
      if (disposed) return;
      setProblem('Chưa lưu được lượt ký. Đang tự thử lại…');
      timer = setTimeout(() => setRetry(n => n + 1), 1500);
    });
    return () => { disposed = true; clearTimeout(timer); };
  }, [head, ready, retry, phone.connecting, phone.token, conversationRef, setConversation, setMessages]);

  // Each translation owns only its saved message. Never await this in a WebSocket handler.
  useEffect(() => {
    for (const message of messages) {
      if (message.signTurn?.status !== 'pending') {
        if (speaking.current.delete(message.id) && current.current.autoSpeak) speakSentence(message.text);
        continue;
      }
      // Reserve browser connections for turn saves, camera and companion sync.
      if (translating.current.size >= 2 || translating.current.has(message.id)) continue;
      translating.current.add(message.id);
      void companionRequest<Message>('translate', '', {
        conversationId: message.conversationId, messageId: message.id,
      }).then(updated => {
        setMessages(prev => prev.map(m => m.id === updated.id && m.conversationId === updated.conversationId ? updated : m));
      }).catch(() => {
        // A dropped HTTP reply may already have been persisted. Retry by the same ID.
        setTimeout(() => setRetry(n => n + 1), 2000);
      }).finally(() => translating.current.delete(message.id));
    }
  }, [messages, setMessages, retry]);

  const displayed = useMemo(() => {
    const saved = new Set(messages.map(m => m.signTurn?.key));
    return [...messages, ...outbox.map(q => q.message).filter(m => !saved.has(m.signTurn?.key))];
  }, [messages, outbox]);
  return { ready, session, live, start, recognize, close, snapshot, displayed, problem, saving: !!head };
}
