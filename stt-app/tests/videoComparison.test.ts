import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { align, status } from '../app/video-comparison/alignment';
import samples from '../app/video-comparison/samples.json';
import lexicon from '../src/lib/glossLexicon07b.json';

test('Kiosk uses the exact Lite manifest and 07b labels', () => {
  const manifest = readFileSync('../docs/kiem-thu/realtime-lite/manifest.tsv', 'utf8')
    .trim().split(/\r?\n/).slice(1).map(l => l.split('\t'));
  assert.equal(samples.length, 15);
  assert.deepEqual(samples.map(s => [s.id, s.glosses.join(' | '), String(s.glosses.length)]),
    manifest.map(([id, , glosses, count]) => [id, glosses, count]));
  const names = new Set(Object.values(lexicon).map(x => x.label));
  assert.ok(samples.every(s => s.glosses.every(g => names.has(g))));
  const old = new Set(samples.slice(0, 10).flatMap(s => s.glosses));
  assert.ok(samples.slice(10).every(s => s.glosses.some(g => !old.has(g))));
});

test('alignment preserves repeated signs, substitutions and gaps', () => {
  const a = ['Mẹ', 'Cần', 'Uống', 'Nước'];
  assert.deepEqual(align(a, ['Mẹ', 'Uống', 'Trà']).map(status), ['Khớp', 'Thiếu', 'Khớp', 'Khác']);
  assert.deepEqual(align(a, ['Em', ...a]).map(status), ['Thừa', 'Khớp', 'Khớp', 'Khớp', 'Khớp']);
  assert.deepEqual(align(a, []).map(status), Array(4).fill('Thiếu'));
  assert.equal(align(['Em', 'Em'], ['Em']).filter(s => status(s) === 'Thiếu').length, 1);

  const timed = align(a, [
    { label: 'Mẹ', start: 0.2, end: 1.4 },
    { label: 'Em', start: 1.5, end: 2.2 },
    { label: 'Uống', start: -0.1, end: 3.1 },
    { label: 'Trà', start: 4.0, end: 3.5 },
  ]);
  assert.deepEqual(timed.map(status), ['Khớp', 'Khác', 'Khớp', 'Khác']);
  assert.deepEqual(timed[0].segment, { start: 0.2, end: 1.4 });
  assert.deepEqual(timed[2].segment, { start: 0, end: 3.1 });
  assert.equal(timed[3].segment, undefined);

  const withGap = align(a, [
    { label: 'Mẹ', start: 0.2, end: 1.1 },
    { label: 'Uống', start: 1.5, end: 2.5 },
  ]);
  assert.deepEqual(withGap.map(status), ['Khớp', 'Thiếu', 'Khớp', 'Thiếu']);
  assert.equal(withGap[1].segment, undefined);
  assert.deepEqual(withGap[2].segment, { start: 1.5, end: 2.5 });
});
