'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { Conversation, Message, MessageSource, SignGloss, SignSentence } from '../src/contracts';
import { Header, type SystemStatusBadge } from '../src/components/Header';
import { ConversationArea } from '../src/components/ConversationArea';
import { Composer } from '../src/components/Composer';
import { HistoryDrawer } from '../src/components/HistoryDrawer';
import { SettingsView } from '../src/components/SettingsView';
import { SlrDock } from '../src/components/SlrDock';
import { useSignTurns } from '../src/lib/useSignTurns';
import {
  loadSlrSettings,
  saveSlrSettings,
  resolveSlrBaseUrl,
  toWsUrl,
  DEFAULT_SLR_SETTINGS,
  type SlrSettings,
} from '../src/lib/slrSettings';
import {
  startSlrSession,
  stopSlrSession,
  retryNotice,
  type SegmenterState,
  type SlrWsEvent,
} from '../src/lib/slrClient';
import { SentenceSigningCard } from '../src/components/SentenceSigningCard';

import { PairDialog } from '../src/components/PairDialog';
import { SignPlayback } from '../src/components/SignPlayback';
import { appendSignQueue, observeSignSnapshot, type PlaybackBaseline } from '../src/lib/signPlaybackQueue';
import { companionRequest, useCompanion } from '../src/lib/companion';
import { subscribeSpeaking, unlockAudio } from '../src/lib/slrTts';

type KeyboardBridge = {
  onScreenKeyboardChange?: (listener: (visible: boolean) => void) => () => void;
};

export default function Home() {
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState<string>('');
  const conversationRef = useRef<Conversation | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [showPair, setShowPair] = useState(false);
  const autoRequested = useRef(false);
  const [signEnabled, setSignEnabled] = useState(false);
  const [signQueue, setSignQueue] = useState<Message[]>([]);
  const signBaseline = useRef<PlaybackBaseline>({ conversationId: null, seen: new Set() });
  const phone = useCompanion((data, continuous) => {
    if (data.textToSign === true && data.messages) {
      const next = observeSignSnapshot(signBaseline.current, data.conversation?.id ?? null, data.messages, continuous);
      signBaseline.current = next.baseline;
      if (next.arrivals.length) setSignQueue(queue => appendSignQueue(queue, next.arrivals));
    }
    if (data.conversation && data.messages) {
      conversationRef.current = data.conversation;
      setConversation(data.conversation);
      setMessages(data.messages);
    }
  });

  const [isHistoryOpen, setIsHistoryOpen] = useState<boolean>(false);
  const [sharingBusy, setSharingBusy] = useState(false);
  const [sharingError, setSharingError] = useState<string | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [keyboardCeiling, setKeyboardCeiling] = useState<number>();
  const [isOskOpen, setIsOskOpen] = useState<boolean>(false);
  const systemKeyboardOpen = useRef(false);
  const lastOskReqRef = useRef<{ visible: boolean; at: number } | null>(null);
  const baseViewportHeightRef = useRef<number>(0);

  // SLR Live + Unified Conversation State
  const [hasMounted, setHasMounted] = useState<boolean>(false);
  const [slrSettings, setSlrSettings] = useState<SlrSettings>(DEFAULT_SLR_SETTINGS);
  const [slrWsConnected, setSlrWsConnected] = useState<boolean>(false);
  const [slrRunning, setSlrRunning] = useState<boolean>(false);
  const [slrDraining, setSlrDraining] = useState<boolean>(false);
  const [slrBusy, setSlrBusy] = useState<boolean>(false);
  const [segmenterState, setSegmenterState] = useState<SegmenterState>('UNKNOWN');
  const [slrArms, setSlrArms] = useState<(string | null)[]>([null, null]);
  const [captureFps, setCaptureFps] = useState<number>(0);
  const [queueDepth, setQueueDepth] = useState<number>(0);
  const [lastTiming, setLastTiming] = useState<{
    preprocessing_seconds?: number;
    inference_seconds?: number;
  } | null>(null);
  const [slrError, setSlrError] = useState<string | null>(null);
  const [signHint, setSignHint] = useState<string | null>(null);
  const [modelInfo, setModelInfo] = useState<{ signingModel: string | null; otaVersion: string | null } | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemStatusBadge | null>(null);
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const lastActivityRef = useRef<string>('');
  const sendKeyRef = useRef<{ fp: string; id: string } | null>(null);

  const signing = slrBusy || slrRunning || slrDraining;
  const activePlayback = signEnabled && !signing && signQueue[0]?.conversationId === conversation?.id ? signQueue[0] : undefined;
  const wasPlaying = useRef(false);
  useEffect(() => {
    if (signing && wasPlaying.current) setSignQueue(queue => queue.slice(1));
    wasPlaying.current = Boolean(activePlayback);
  }, [signing, activePlayback]);
  useEffect(() => {
    signBaseline.current = { conversationId: null, seen: new Set() };
    setSignQueue([]);
  }, [phone.token]);
  useEffect(() => { if (!signEnabled) setSignQueue([]); }, [signEnabled]);
  function resetSignPlayback() { setSignQueue([]); }

  conversationRef.current = conversation;
  const { ready, session: activeSessionIdRef, live: liveGlosses, start, recognize, close, snapshot,
    displayed, saving, problem } = useSignTurns({
    conversation, conversationRef, setConversation, messages, setMessages, phone, autoSpeak: slrSettings.autoSpeak,
    onFirstMessage(id) {
      if (autoRequested.current) return;
      autoRequested.current = true;
      void phone.connect({ conversationId: id, automatic: true });
    },
  });

  useEffect(() => {
    setHasMounted(true);
    setSlrSettings(loadSlrSettings());
    let disposed = false;
    const readModel = () => {
      void fetch('/api/text-to-sign', { cache: 'no-store' })
        .then(r => r.json()).then(data => { if (!disposed) setSignEnabled(data.enabled === true); })
        .catch(() => {});
      void fetch('/api/model-info', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => { if (!disposed && d) setModelInfo(d); })
        .catch(() => {});
    };
    readModel();
    const timer = setInterval(readModel, 15000);
    const readSystemStatus = () => {
      void fetch('/api/system-status', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => {
          if (disposed || !d || typeof d !== 'object') return;
          if (d.available === true && typeof d.state === 'string' && typeof d.label === 'string') {
            setSystemStatus({
              state: d.state,
              ledColor: typeof d.ledColor === 'string' ? d.ledColor : 'off',
              label: d.label,
              detail: typeof d.detail === 'string' ? d.detail : undefined,
            });
          } else {
            setSystemStatus(null);
          }
        })
        .catch(() => {});
    };
    readSystemStatus();
    const statusTimer = setInterval(readSystemStatus, 1500);
    const unsubSpeak = subscribeSpeaking((speaking) => {
      if (!disposed) setIsSpeaking(speaking);
    });
    const onGesture = () => unlockAudio();
    window.addEventListener('pointerdown', onGesture, { once: true, passive: true });
    window.addEventListener('keydown', onGesture, { once: true, passive: true });
    return () => {
      disposed = true;
      clearInterval(timer);
      clearInterval(statusTimer);
      unsubSpeak();
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
    };
  }, []);

  const slrBaseUrl = useMemo(
    () =>
      hasMounted
        ? resolveSlrBaseUrl(slrSettings.slrBaseUrl)
        : 'http://127.0.0.1:8765',
    [hasMounted, slrSettings.slrBaseUrl]
  );
  const slrBaseUrlRef = useRef<string>(slrBaseUrl);
  slrBaseUrlRef.current = slrBaseUrl;

  useEffect(() => {
    const bridge = (window as Window & { electronAPI?: KeyboardBridge }).electronAPI;
    return bridge?.onScreenKeyboardChange?.((visible) => {
      // A native event supersedes pending /api/osk responses and resize estimates.
      lastOskReqRef.current = null;
      systemKeyboardOpen.current = visible;
      setIsOskOpen(visible);
      // The NH2067 keyboard covers the lower part of the screen even when
      // Wayland does not resize the Electron surface. Leave room above it.
      setKeyboardCeiling(visible ? Math.floor(window.screen.height * 0.58) : undefined);
    });
  }, []);

  useEffect(() => {
    if (isOskOpen || typeof window === 'undefined') return;
    const updateBaseHeight = () => {
      if (window.innerHeight > 0) {
        baseViewportHeightRef.current = window.innerHeight;
      }
    };
    updateBaseHeight();
    window.addEventListener('resize', updateBaseHeight);
    return () => window.removeEventListener('resize', updateBaseHeight);
  }, [isOskOpen]);

  const computeOskCeiling = useCallback((visible: boolean): number | undefined => {
    if (!visible || typeof window === 'undefined') return undefined;
    if (systemKeyboardOpen.current) return Math.floor(window.screen.height * 0.58);
    const vh = window.innerHeight || 564;
    const baseVh = baseViewportHeightRef.current;
    // When labwc resizes the maximized Firefox viewport for Squeekboard's exclusive zone
    // (landscape ~564 -> ~354, portrait ~988 -> ~680), let h-dvh fill 100% with 0px gap.
    if (vh <= 420 || (baseVh > 0 && baseVh - vh >= 120)) return undefined;
    return Math.max(336, vh - 210);
  }, []);

  useEffect(() => {
    if (!isOskOpen) return;
    const handleResize = () => {
      setKeyboardCeiling(computeOskCeiling(true));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [isOskOpen, computeOskCeiling]);

  const requestOskVisible = useCallback(async (visible: boolean) => {
    const now = Date.now();
    const prev = lastOskReqRef.current;
    if (prev && prev.visible === visible && now - prev.at < 80) {
      return;
    }
    const request = { visible, at: now };
    lastOskReqRef.current = request;

    setIsOskOpen(visible);
    setKeyboardCeiling(computeOskCeiling(visible));
    try {
      const res = await fetch('/api/osk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ visible }),
      });
      if (res.ok) {
        const data = (await res.json()) as { visible?: boolean; supported?: boolean };
        if (lastOskReqRef.current === request && data?.supported === false && !systemKeyboardOpen.current) {
          setIsOskOpen(false);
          setKeyboardCeiling(undefined);
        }
      }
    } catch {
      // Best-effort OSK trigger
    }
  }, [computeOskCeiling]);

  async function handleSharing() {
    const current = conversationRef.current;
    if (!current || sharingBusy) return;
    const sharingEnabled = current.sharingEnabled !== true;
    if (sharingEnabled && !window.confirm(
      'Chia sẻ toàn bộ hội thoại này và các tin nhắn tiếp theo với quản trị viên trên Web Admin? Bạn có thể tắt chia sẻ bất cứ lúc nào. Để yêu cầu xử lý nội dung đã gửi, hãy liên hệ bộ phận hỗ trợ.'
    )) return;
    setSharingError(null);
    setSharingBusy(true);
    try {
      const response = await fetch(`/api/conversations/${encodeURIComponent(current.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sharingEnabled }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error('sharing update failed');
      const updated: Conversation = await response.json();
      setConversation(previous => previous?.id === updated.id
        ? { ...previous, sharingEnabled: updated.sharingEnabled } : previous);
    } catch {
      setSharingError('Chưa xác nhận được thay đổi chia sẻ. Hãy mở lại hội thoại để kiểm tra.');
    } finally {
      setSharingBusy(false);
    }
  }

  // Send message handler (First message creates conversation; subsequent appends)
  const handleSendMessage = useCallback(async (
    text: string,
    sources: MessageSource[],
    signGlosses?: SignGloss[],
    signSentence?: SignSentence
  ): Promise<boolean> => {
    try {
      if (phone.connecting) return false;
      if (phone.token) return phone.send({ text, sources, signGlosses, signSentence });
      const currentConv = conversationRef.current;
      const fp = `${currentConv?.id ?? 'new'}:${text}`;
      if (!sendKeyRef.current || sendKeyRef.current.fp !== fp) {
        sendKeyRef.current = { fp, id: crypto.randomUUID().replace(/-/g, '') };
      }
      const clientRequestId = sendKeyRef.current.id;
      if (!currentConv) {
        // First message of conversation
        const response = await fetch('/api/conversations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, sources, signGlosses, signSentence, clientRequestId }),
          signal: AbortSignal.timeout(15000),
        });

        if (!response.ok) {
          return false;
        }

        const data: { conversation: Conversation; message: Message } =
          await response.json();
        sendKeyRef.current = null;
        conversationRef.current = data.conversation;
        setConversation(data.conversation);
        setMessages([data.message]);
        if (!autoRequested.current && !phone.token) {
          autoRequested.current = true;
          void phone.connect({ conversationId: data.conversation.id, automatic: true });
        }
        return true;
      } else {
        // Subsequent message in existing conversation
        const response = await fetch(
          `/api/conversations/${encodeURIComponent(currentConv.id)}/messages`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text, sources, signGlosses, signSentence, clientRequestId }),
            signal: AbortSignal.timeout(15000),
          }
        );

        if (!response.ok) {
          return false;
        }

        const newMessage: Message = await response.json();
        sendKeyRef.current = null;
        setMessages((prev) => (prev.some((m) => m.id === newMessage.id) ? prev : [...prev, newMessage]));
        return true;
      }
    } catch {
      return false;
    }
  }, [phone.token, phone.connecting]);

  useEffect(() => {
    if (!hasMounted || !ready) return;
    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let hintTimer: ReturnType<typeof setTimeout> | undefined;
    const hint = (message: string | null) => {
      clearTimeout(hintTimer);
      setSignHint(message);
      if (message) hintTimer = setTimeout(() => setSignHint(null), 3500);
    };
    const connect = () => {
      if (disposed) return;
      try { ws = new WebSocket(`${toWsUrl(slrBaseUrl)}/ws/live`); }
      catch { scheduleReconnect(); return; }
      ws.onopen = () => { setSlrWsConnected(true); setSlrError(null); };
      ws.onclose = () => { setSlrWsConnected(false); setRemaining(null); scheduleReconnect(); };
      ws.onerror = () => {};
      ws.onmessage = event => {
        let msg: SlrWsEvent;
        try { msg = JSON.parse(String(event.data)); } catch { return; }
        if (msg.type === 'snapshot') {
          hint(null);
          const snap = msg.snapshot;
          snapshot(snap);
          setSlrRunning(Boolean(snap.running)); setSlrDraining(Boolean(snap.draining));
          setSlrError(snap.last_error ?? null);
          setRemaining(snap.rest_remaining_seconds ?? null);
          setSegmenterState(snap.segmenter_state ?? 'UNKNOWN'); setSlrArms(snap.arms ?? [null, null]); setCaptureFps(snap.capture_fps ?? 0); setQueueDepth(snap.queue_depth ?? 0);
        } else if (msg.type === 'session_started') {
          hint(null);
          start(msg.session_id ?? null);
          setSlrError(null);
          void requestOskVisible(false); setRemaining(null); setSlrRunning(true); setSlrDraining(false); setSegmenterState('UNKNOWN'); setSlrArms([null, null]);
        } else if (msg.type === 'status') {
          if (msg.segmenter_state === 'CAPTURING') hint(null);
          setSlrError((prev) => (prev && prev.includes('Vision Backend') ? null : prev));
          setRemaining(msg.rest_remaining_seconds ?? null);
          setSegmenterState(msg.segmenter_state ?? 'UNKNOWN'); setSlrArms(msg.arms ?? [null, null]); setQueueDepth(msg.queue_depth ?? 0); setCaptureFps(msg.capture_fps ?? 0);
        } else if (msg.type === 'segment_rejected' || msg.type === 'segment_incomplete') {
          if (msg.session_id && msg.session_id !== activeSessionIdRef.current) return;
          hint(retryNotice(msg.segment.reason, msg.segment.segment_id));
        } else if (msg.type === 'gloss_result') {
          if (msg.session_id && msg.session_id !== activeSessionIdRef.current) return;
          hint(null);
          setLastTiming(msg.gloss.timing ?? null);
          recognize(msg.gloss);
        } else if (msg.type === 'utterance_ready') {
          if (msg.session_id && msg.session_id !== activeSessionIdRef.current) return;
          close(msg.utterance);
        } else if (msg.type === 'session_stopped') {
          if (msg.snapshot.session_id !== activeSessionIdRef.current) return;
          setRemaining(null);
          setSlrRunning(Boolean(msg.snapshot.running)); setSlrDraining(Boolean(msg.snapshot.draining));
          snapshot(msg.snapshot);
        } else if (msg.type === 'error') setSlrError(msg.message || 'Lỗi từ máy chủ nhận dạng SLR.');
        else if (msg.type === 'error_cleared') setSlrError(null);
      };
    };
    const scheduleReconnect = () => { if (!disposed && reconnectTimer === null) reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, 2000); };
    connect();
    return () => { disposed = true; clearTimeout(hintTimer); if (reconnectTimer) clearTimeout(reconnectTimer); ws?.close(); };
  }, [hasMounted, ready, slrBaseUrl, activeSessionIdRef, start, snapshot, recognize, close, requestOskVisible]);

  const handleSlrSettingsChange = useCallback((next: SlrSettings) => {
    const saved = saveSlrSettings(next);
    setSlrSettings(saved);
  }, []);

  const handleToggleSigning = useCallback(async () => {
    if (slrBusy) return;
    setSlrBusy(true);
    setSlrError(null);
    try {
      if (slrRunning || slrDraining) {
        const snap = await stopSlrSession(slrBaseUrl);
        if (snap.session_id === activeSessionIdRef.current) snapshot(snap);
        setSlrRunning(Boolean(snap.running));
        setSlrDraining(Boolean(snap.draining));
      } else {
        void requestOskVisible(false);
        const snap = await startSlrSession(slrBaseUrl, slrSettings.cameraIndex);
        start(snap.session_id);
        setSlrRunning(Boolean(snap.running));
        setSlrDraining(Boolean(snap.draining));
        setSegmenterState(snap.segmenter_state ?? 'UNKNOWN');
      }
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : `Không kết nối được máy chủ SLR (${slrBaseUrl}).`;
      setSlrError(msg);
    } finally {
      setSlrBusy(false);
    }
  }, [slrBusy, slrRunning, slrDraining, slrBaseUrl, slrSettings.cameraIndex, requestOskVisible, activeSessionIdRef, start, snapshot]);

  const handleFinishSentence = async (utteranceId: string) => {
    const session = activeSessionIdRef.current;
    setSlrBusy(true);
    try {
      const response = await fetch(`${slrBaseUrlRef.current}/api/session/utterance/finish`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: session, utterance_id: utteranceId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Chưa hoàn tất lượt ký.');
      if (activeSessionIdRef.current === session) {
        for (const turn of data.state?.utterances ?? []) if (turn.utterance_id === utteranceId) close(turn);
      }
    } catch (error) {
      setSlrError(error instanceof Error ? error.message : 'Chưa hoàn tất lượt ký.');
    } finally { setSlrBusy(false); }
  };

  // History Drawer openers / actions
  function handleOpenHistory() {
    void requestOskVisible(false);
    setIsHistoryOpen(true);
  }

  function handleCloseHistory() {
    setIsHistoryOpen(false);
  }

  async function handleSelectConversation(id: string) {
    if ((liveGlosses.length || saving) && id !== conversationRef.current?.id) {
      setSlrError('Hãy chờ kết thúc lượt ký trước khi đổi hội thoại.'); setIsHistoryOpen(false); return;
    }
    if (conversation && conversation.id === id) {
      setIsHistoryOpen(false);
      return;
    }
    resetSignPlayback();
    phone.disconnect();
    setDraft('');
    try {
      const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`);
      if (res.ok) {
        const data: { conversation: Conversation; messages: Message[] } =
          await res.json();
        setConversation(data.conversation);
        setMessages(data.messages);
      }
    } catch {
      // Ignore fetch error
    } finally {
      setIsHistoryOpen(false);
    }
  }

  function handleNewConversation() {
    if (liveGlosses.length || saving) {
      setSlrError('Hãy chờ kết thúc lượt ký trước khi tạo hội thoại mới.'); setIsHistoryOpen(false); return;
    }
    resetSignPlayback();
    phone.disconnect();
    setShowPair(false);
    autoRequested.current = true;
    void phone.connect({ conversationId: null, automatic: true });
    conversationRef.current = null;
    setDraft('');
    setConversation(null);
    setMessages([]);
    setIsHistoryOpen(false);
  }

  // Settings View openers / actions
  function handleOpenSettings() {
    void requestOskVisible(false);
    setIsSettingsOpen(true);
  }

  function handleCloseSettings() {
    void requestOskVisible(false);
    setIsSettingsOpen(false);
  }

  function handleActiveConversationDeleted() {
    autoRequested.current = false;
    resetSignPlayback();
    phone.disconnect();
    setConversation(null);
    setMessages([]);
    setDraft('');
  }

  phone.relay.current = {
    live: { session: activeSessionIdRef.current, connected: slrWsConnected, running: slrRunning,
      draining: slrDraining, state: segmenterState, glosses: liveGlosses.slice(-40) },
  };
  const isTranslating = displayed.some(m => m.signTurn?.status === 'pending');

  useEffect(() => {
    const payload = {
      recording: false,
      translating: isTranslating,
      speaking: isSpeaking,
      wsConnected: slrWsConnected,
    };
    const serialized = JSON.stringify(payload);
    const sendActivity = () => {
      void fetch('/api/system-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: serialized,
      }).catch(() => {});
    };
    if (serialized !== lastActivityRef.current) {
      lastActivityRef.current = serialized;
      sendActivity();
    }
    if (!isTranslating && !isSpeaking) return;
    const keepalive = setInterval(sendActivity, 4000);
    return () => clearInterval(keepalive);
  }, [isTranslating, isSpeaking, slrWsConnected]);

  const showSlrDock = slrRunning || slrDraining;
  const showLiveCard = showSlrDock || liveGlosses.length > 0;

  return (
    <main
      className="relative flex h-dvh w-full flex-col overflow-hidden bg-[#F5F7F9] text-[#18212B]"
      style={{ maxHeight: isOskOpen ? keyboardCeiling : undefined }}
      onPointerDownCapture={(e) => {
        if (!isOskOpen) return;
        const target = e.target as HTMLElement | null;
        if (!target) return;
        if (
          target.closest('textarea, input, select, [data-testid="osk-button"], [data-testid="send-button"], [data-testid="live-signing-card"]')
        ) {
          return;
        }
        if (
          typeof document !== 'undefined' &&
          document.activeElement instanceof HTMLElement &&
          (document.activeElement.tagName === 'TEXTAREA' || document.activeElement.tagName === 'INPUT')
        ) {
          document.activeElement.blur();
        }
        void requestOskVisible(false);
      }}
      onFocusCapture={(e) => {
        const target = e.target as HTMLElement | null;
        if (!target) return;
        if (target.tagName === 'TEXTAREA') {
          void requestOskVisible(true);
        } else if (
          target.tagName === 'INPUT' &&
          !['checkbox', 'radio', 'button', 'submit', 'range'].includes(
            (target as HTMLInputElement).type
          )
        ) {
          void requestOskVisible(true);
        }
      }}
    >
      {/* Top Header */}
      <Header
        onOpenHistory={handleOpenHistory}
        onOpenSettings={handleOpenSettings}
        systemStatus={systemStatus}
        phone={<button type="button" data-testid="phone-link" className="min-h-11 rounded-xl px-2 font-semibold text-teal-800 hover:bg-teal-50"
          disabled={phone.connecting}
          onClick={() => {
            if (phone.paired) { resetSignPlayback(); phone.disconnect(); return; }
            void requestOskVisible(false);
            setShowPair(true);
            autoRequested.current = true;
            if (!phone.invite) void phone.connect({ conversationId: conversation?.id ?? null });
          }}>
          {phone.paired ? 'Ngắt ghép' : phone.invite ? 'Xem mã QR' : 'Ghép điện thoại'}
        </button>}
        isSigning={showSlrDock}
        isSigningBusy={slrBusy}
        onToggleSigning={() => void handleToggleSigning()}
      />

      {conversation && !isOskOpen && (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-3 px-3">
          {sharingError && <p role="alert" className="text-sm text-red-700">{sharingError}</p>}
          <button type="button" aria-pressed={conversation.sharingEnabled === true} disabled={sharingBusy}
            onClick={() => void handleSharing()}
            className="min-h-11 rounded-lg px-2 text-sm font-semibold text-teal-900 hover:bg-teal-50 disabled:opacity-50">
            Chia sẻ hội thoại · {conversation.sharingEnabled === true ? 'Bật' : 'Tắt'}
          </button>
        </div>
      )}

      {phone.invite && showPair && <PairDialog invite={phone.invite} mail={phone.mail} onEmail={phone.email}
        onHide={() => setShowPair(false)} onCancel={phone.disconnect}/>}
      {phone.invite && !showPair && phone.mail && <p role="status" className="bg-teal-50 px-4 py-2 text-center text-teal-950">{phone.mail}</p>}
      {problem && <p role="alert" className="text-center text-red-700">{problem}</p>}
      {slrError && !showSlrDock && (
        <div
          role="alert"
          data-testid="slr-error-banner"
          className="flex items-center justify-between gap-3 border-b border-[#FCA5A5] bg-[#FEF2F2] px-4 py-2 text-[15px] font-medium text-[#B91C1C]"
        >
          <span>{slrError}</span>
          <button
            type="button"
            onClick={() => setSlrError(null)}
            className="text-[14px] font-semibold underline cursor-pointer shrink-0"
          >
            Đóng
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-y-2 overflow-y-auto min-[900px]:landscape:flex-row min-[900px]:landscape:overflow-hidden">
        {(showSlrDock || liveGlosses.length > 0) && (
          <SlrDock
            slrBaseUrl={slrBaseUrl}
            running={slrRunning}
            draining={slrDraining}
            segmenterState={segmenterState}
            remaining={remaining}
            arms={slrArms}
            wsConnected={slrWsConnected}
            captureFps={captureFps}
            queueDepth={queueDepth}
            lastTiming={lastTiming}
            showDiagnostics={slrSettings.showDiagnostics}
            errorMessage={slrError}
            signHint={signHint}
            busy={slrBusy}
            compact={isOskOpen}
            modelInfo={modelInfo}
            onStop={() => void handleToggleSigning()}
          />
        )}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {showLiveCard && (
            <div className="max-h-[180px] shrink-0 overflow-y-auto px-3 py-2">
              <SentenceSigningCard glosses={liveGlosses} onFinish={handleFinishSentence}
                pendingRecognition={slrBusy || slrDraining || queueDepth > 0 || segmenterState === 'CAPTURING' || segmenterState === 'END_PENDING'} />
            </div>
          )}
          {activePlayback ? <SignPlayback key={activePlayback.id} message={activePlayback}
            onDone={() => setSignQueue(queue => queue.filter(m => m.id !== activePlayback.id))}
            onFailure={() => { if (phone.token) void companionRequest('sign-playback-error', phone.token,
              { messageId: activePlayback.id }).catch(() => {}); }}/>
            : <ConversationArea signing={showLiveCard} messages={displayed} className="-order-1" textToSign={signEnabled}
              onReplaySign={signing ? undefined : message => setSignQueue(queue => appendSignQueue(queue, [message]))} />}

          {/* Shared Bottom Composer */}
          {!showLiveCard && <Composer
            onSendMessage={handleSendMessage}
            draft={draft}
            onDraftChange={setDraft}
            connected={slrWsConnected}
            onSign={() => void handleToggleSigning()}
            busy={slrBusy}
            isOskOpen={isOskOpen}
            onRequestOsk={(visible) => void requestOskVisible(visible)}
          />}
        </div>
      </div>

      {/* History Drawer */}
      <HistoryDrawer
        isOpen={isHistoryOpen}
        onClose={handleCloseHistory}
        activeConversationId={conversation?.id}
        onSelectConversation={handleSelectConversation}
        onNewConversation={handleNewConversation}
      />

      {/* Settings View */}
      <SettingsView
        isOpen={isSettingsOpen}
        signingBusy={showSlrDock || slrBusy}
        onClose={handleCloseSettings}
        activeConversationId={conversation?.id}
        onActiveConversationDeleted={handleActiveConversationDeleted}
        slrSettings={slrSettings}
        onSlrSettingsChange={handleSlrSettingsChange}
        modelInfo={modelInfo}
      />
    </main>
  );
}
