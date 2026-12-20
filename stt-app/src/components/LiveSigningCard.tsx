'use client';

import type { SignGloss } from '../contracts';
import type { SlrGlossRecord } from '../lib/slrClient';

export interface LiveGlossItem extends SignGloss {
  confidence: number;
  lowConfidence: boolean;
}

export function toLiveGlossItem({ segment_id, utterance_id, raw }: SlrGlossRecord): LiveGlossItem {
  return {
    segmentId: segment_id, utteranceId: utterance_id,
    label: raw.top1_label, originalLabel: raw.top1_label, labelId: raw.top1_id,
    status: raw.low_confidence ? 'unconfirmed' : 'recognized',
    confidence: raw.confidence, lowConfidence: raw.low_confidence,
    top3: (raw.top5 ?? []).slice(0, 3),
  };
}

export function LiveGlosses({ glosses, emptyText }: { glosses: LiveGlossItem[]; emptyText: string }) {
  return <div aria-live="polite" className="flex min-h-10 flex-wrap items-center gap-2">
    {!glosses.length && <span className="text-base text-slate-600">{emptyText}</span>}
    {glosses.map(g => <span key={g.segmentId}
      className={`rounded-lg px-3 py-1 text-[22px] font-bold ${g.lowConfidence
        ? 'bg-orange-100 text-orange-900' : 'bg-emerald-100 text-emerald-900'}`}>
      {g.label}
    </span>)}
  </div>;
}
