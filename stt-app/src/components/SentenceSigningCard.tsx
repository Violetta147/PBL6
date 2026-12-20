'use client';

import { LiveGlosses, type LiveGlossItem } from './LiveSigningCard';

export function SentenceSigningCard({ glosses, pendingRecognition, onFinish }: {
  glosses: LiveGlossItem[];
  pendingRecognition: boolean;
  onFinish: (utteranceId: string) => void;
}) {
  return <article aria-label="Thẻ đang ký trực tiếp" data-testid="live-signing-card"
    className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
    <LiveGlosses glosses={glosses} emptyText="Chờ ký hiệu mới…"/>
    {!!glosses.length && <button type="button" data-testid="slr-save-message-button"
      disabled={pendingRecognition} onClick={() => onFinish(glosses[0].utteranceId)}
      className="min-h-11 shrink-0 rounded-xl bg-teal-700 px-3 py-2 font-semibold text-white disabled:opacity-45">
      Kết thúc câu
    </button>}
  </article>;
}
