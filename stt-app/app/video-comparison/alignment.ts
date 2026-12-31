export type PredictedSegment = { label: string; start?: number; end?: number };
export type Slot = { expected?: string; predicted?: string; segment?: { start: number; end: number } };
export function status(slot: Slot) {
  if (!slot.expected) return 'Thừa';
  if (!slot.predicted) return 'Thiếu';
  return slot.expected === slot.predicted ? 'Khớp' : 'Khác';
}

function toSegment(item: string | PredictedSegment): { label: string; segment?: { start: number; end: number } } {
  if (typeof item === 'string') return { label: item };
  const hasRange = Number.isFinite(item.start) && Number.isFinite(item.end) && (item.end as number) > (item.start as number);
  return {
    label: item.label,
    segment: hasRange ? { start: Math.max(0, item.start as number), end: item.end as number } : undefined,
  };
}

// Unit edit costs match Lite GER. Preserve exact matches after a missed sign.
export function align(a: string[], b: readonly (string | PredictedSegment)[]): Slot[] {
  const predicted = b.map(toSegment);
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  d[0] = Array.from({ length: predicted.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= predicted.length; j++) {
      d[i][j] = a[i - 1] === predicted[j - 1].label ? d[i - 1][j - 1]
        : 1 + Math.min(d[i - 1][j - 1], d[i - 1][j], d[i][j - 1]);
    }
  }
  const slots: Slot[] = [];
  let i = a.length, j = predicted.length;
  while (i || j) {
    if (i && j && (a[i - 1] === predicted[j - 1].label || d[i][j] === d[i - 1][j - 1] + 1)) {
      const p = predicted[--j];
      slots.push({ expected: a[--i], predicted: p.label, ...(p.segment ? { segment: p.segment } : {}) });
    } else if (i && d[i][j] === d[i - 1][j] + 1) {
      slots.push({ expected: a[--i] });
    } else {
      const p = predicted[--j];
      slots.push({ predicted: p.label, ...(p.segment ? { segment: p.segment } : {}) });
    }
  }
  return slots.reverse();
}
