export interface SpeakOutputOptions {
  glossIds?: number[];
  labels?: string[];
  sentence?: string | null;
  slrBaseUrl: string;
}

interface QueueItem {
  url: string;
  label: string;
}

interface SentenceItem {
  text: string;
  onStatus?: (status: string) => void;
}

const audioQueue: QueueItem[] = [];
const sentenceQueue: SentenceItem[] = [];
let activeAudio: HTMLAudioElement | null = null;
let activeObjectUrl: string | null = null;
let isPlaying = false;
let isSpeakingSentence = false;
let lastNotifiedSpeaking = false;
const speakingListeners = new Set<(speaking: boolean) => void>();
let activeStatusCb: ((status: string) => void) | undefined;
let audioUnlocked = false;

function emitSpeakingState(): void {
  const active = isPlaying || isSpeakingSentence;
  if (active === lastNotifiedSpeaking) return;
  lastNotifiedSpeaking = active;
  for (const listener of speakingListeners) {
    try {
      listener(active);
    } catch {
      // Ignore listener errors.
    }
  }
}

export function subscribeSpeaking(listener: (speaking: boolean) => void): () => void {
  speakingListeners.add(listener);
  return () => {
    speakingListeners.delete(listener);
  };
}

export function unlockAudio(): void {
  if (audioUnlocked || typeof window === 'undefined') return;
  audioUnlocked = true;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    }
  } catch {
    // Ignore when AudioContext is unavailable.
  }
}

function notify(status: string): void {
  if (activeStatusCb) {
    try {
      activeStatusCb(status);
    } catch {
      // Ignore UI callback failures.
    }
  }
}

function revokeActiveUrl(): void {
  if (activeObjectUrl) {
    try {
      URL.revokeObjectURL(activeObjectUrl);
    } catch {
      // Ignore revoke failures.
    }
    activeObjectUrl = null;
  }
}

function playNext(): void {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') {
    audioQueue.length = 0;
    isPlaying = false;
    return;
  }

  const next = audioQueue.shift();
  if (!next) {
    isPlaying = false;
    activeAudio = null;
    notify('');
    emitSpeakingState();
    return;
  }

  isPlaying = true;
  emitSpeakingState();
  notify(`Đang phát loa: "${next.label}"`);

  const audio = new Audio(next.url);
  activeAudio = audio;

  const advance = () => {
    if (activeAudio === audio) {
      activeAudio = null;
      playNext();
    }
  };

  audio.addEventListener('ended', advance, { once: true });
  audio.addEventListener('error', advance, { once: true });

  void audio.play().catch(() => {
    // Browser autoplay policy may block until first user gesture; fail gracefully.
    advance();
  });
}

function speakWithBrowserSynthesis(item: SentenceItem, done: () => void): void {
  if (typeof window === 'undefined' || !window.speechSynthesis) {
    item.onStatus?.('Thiết bị chưa hỗ trợ đọc câu.');
    done();
    return;
  }
  const utterance = new SpeechSynthesisUtterance(item.text);
  utterance.lang = 'vi-VN';
  const voice = window.speechSynthesis.getVoices().find(v => v.lang.toLowerCase().startsWith('vi'));
  if (voice) utterance.voice = voice;
  let finished = false;
  let started = false;
  const finish = (status = '') => {
    if (finished) return;
    finished = true;
    clearTimeout(guard);
    item.onStatus?.(status);
    done();
  };
  // Never let a silent/unvoiced browser speechSynthesis stall the sequential queue.
  const guard = setTimeout(() => {
    if (!started) finish('Không đọc được câu trên thiết bị này.');
  }, 1500);
  utterance.onstart = () => {
    started = true;
    item.onStatus?.('Đang đọc câu…');
  };
  utterance.onend = () => finish('');
  utterance.onerror = () => finish('Không đọc được câu trên thiết bị này.');
  window.speechSynthesis.speak(utterance);
}

async function playNextSentence(): Promise<void> {
  if (typeof window === 'undefined') {
    sentenceQueue.length = 0;
    isSpeakingSentence = false;
    emitSpeakingState();
    return;
  }
  const next = sentenceQueue.shift();
  if (!next) {
    isSpeakingSentence = false;
    emitSpeakingState();
    return;
  }
  isSpeakingSentence = true;
  emitSpeakingState();

  try {
    const response = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: next.text }),
      signal: AbortSignal.timeout(18000),
    });
    if (!response.ok || typeof Audio === 'undefined') {
      throw new Error(`tts_http_${response.status}`);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    revokeActiveUrl();
    activeObjectUrl = url;

    const audio = new Audio(url);
    activeAudio = audio;
    next.onStatus?.('Đang đọc câu…');

    const advance = () => {
      if (activeAudio === audio) {
        activeAudio = null;
        revokeActiveUrl();
        next.onStatus?.('');
        void playNextSentence();
      }
    };
    audio.addEventListener('ended', advance, { once: true });
    audio.addEventListener('error', advance, { once: true });
    await audio.play();
  } catch {
    revokeActiveUrl();
    activeAudio = null;
    speakWithBrowserSynthesis(next, () => {
      void playNextSentence();
    });
  }
}

export function stopSpeech(): void {
  if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
  audioQueue.length = 0;
  sentenceQueue.length = 0;
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.src = '';
    } catch {
      // Ignore cleanup failures.
    }
    activeAudio = null;
  }
  revokeActiveUrl();
  isPlaying = false;
  isSpeakingSentence = false;
  notify('');
  emitSpeakingState();
}

/** Queue a finalized Vietnamese sentence for sequential speech output via /api/tts (with browser fallback). */
export function speakSentence(sentence: string, onStatus?: (status: string) => void): void {
  const text = sentence.trim();
  if (!text) return;
  if (typeof window === 'undefined') return;
  sentenceQueue.push({ text, onStatus });
  if (!isSpeakingSentence) {
    void playNextSentence();
  }
}

/**
 * Unified output voice entry point.
 * Step 4 plays sequential offline MP3 clips for clear VSL400 gloss IDs.
 */
export function speakOutput(
  options: SpeakOutputOptions,
  onStatus?: (status: string) => void
): void {
  if (onStatus) {
    activeStatusCb = onStatus;
  }

  const base = options.slrBaseUrl.trim().replace(/\/+$/, '');
  const ids = options.glossIds ?? [];
  const labels = options.labels ?? [];

  if (ids.length === 0) {
    return;
  }

  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    if (!Number.isInteger(id) || id < 0 || id >= 400) continue;
    const label = labels[i] ?? `#${id}`;
    audioQueue.push({
      url: `${base}/api/tts/${id}.mp3`,
      label,
    });
  }

  if (!isPlaying) {
    playNext();
  }
}
