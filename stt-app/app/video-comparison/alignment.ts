export type Slot = { expected?: string; predicted?: string };
export function status(slot: Slot) {
  if (!slot.expected) return 'Thừa';
  if (!slot.predicted) return 'Thiếu';
  return slot.expected === slot.predicted ? 'Khớp' : 'Khác';
}

// Unit edit costs match Lite GER. Preserve exact matches after a missed sign.
export function align(a: string[], b: string[]): Slot[] {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  d[0] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = a[i - 1] === b[j - 1] ? d[i - 1][j - 1]
        : 1 + Math.min(d[i - 1][j - 1], d[i - 1][j], d[i][j - 1]);
    }
  }
  const slots: Slot[] = [];
  let i = a.length, j = b.length;
  while (i || j) {
    if (i && j && (a[i - 1] === b[j - 1] || d[i][j] === d[i - 1][j - 1] + 1)) {
      slots.push({ expected: a[--i], predicted: b[--j] });
    } else if (i && d[i][j] === d[i - 1][j] + 1) {
      slots.push({ expected: a[--i] });
    } else {
      slots.push({ predicted: b[--j] });
    }
  }
  return slots.reverse();
}
