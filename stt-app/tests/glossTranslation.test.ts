import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import lexicon from '../src/lib/glossLexicon07b.json';
import { translateGlosses } from '../src/lib/glossTranslation';

const checkpoint = JSON.parse(readFileSync(new URL(
  '../../slr-m2/models/checkpoints/sl_gcn_bone_07b/07b_bone_seed42/label_map.json',
  import.meta.url,
), 'utf8')) as Record<string, number>;

function ids(...labels: string[]): number[] {
  return labels.map(label => {
    assert.ok(Object.hasOwn(checkpoint, label), `Fixture gloss is outside 07b: ${label}`);
    return checkpoint[label];
  });
}

test('the lexicon covers exactly the 400 frozen ID and label pairs', () => {
  const entries = Object.entries(lexicon);
  assert.equal(entries.length, 400);
  assert.deepEqual(entries.map(([id]) => Number(id)), Array.from({ length: 400 }, (_, id) => id));
  assert.deepEqual(Object.fromEntries(entries.map(([id, entry]) => [entry.label, Number(id)])), checkpoint);
  for (const [id, entry] of entries) {
    assert.ok(entry.text.length, entry.label);
    assert.equal(translateGlosses([Number(id)]).status, 'literal', entry.label);
    if ('signedClassifier' in entry) {
      assert.ok(entry.text.startsWith(`${entry.signedClassifier} `), entry.label);
    }
  }
});

test('time stays in place at the start and moves from the end of a clear clause', () => {
  assert.deepEqual(translateGlosses(ids('Buổi sáng', 'Mẹ', 'Uống', 'Cà phê')), {
    status: 'translated', text: 'Buổi sáng mẹ uống cà phê.', appliedRules: [],
  });
  assert.deepEqual(translateGlosses(ids('Mẹ', 'Uống', 'Cà phê', 'Buổi sáng')), {
    status: 'translated', text: 'Buổi sáng mẹ uống cà phê.', appliedRules: ['front-time'],
  });
  assert.equal(translateGlosses(ids('Anh', 'Đi', 'Việt Nam')).text, 'Anh đi Việt Nam.');
});

test('a final negative modal moves before its action and composes with final time', () => {
  assert.deepEqual(translateGlosses(ids('Mẹ', 'Ăn', 'Phở', 'Không cần')), {
    status: 'translated', text: 'Mẹ không cần ăn phở.', appliedRules: ['move-negative-modal'],
  });
  assert.deepEqual(translateGlosses(ids('Mẹ', 'Không cần', 'Ăn', 'Phở')), {
    status: 'translated', text: 'Mẹ không cần ăn phở.', appliedRules: [],
  });
  assert.deepEqual(translateGlosses(ids('Mẹ', 'Uống', 'Cà phê', 'Không nên', 'Buổi tối')), {
    status: 'translated', text: 'Buổi tối mẹ không nên uống cà phê.',
    appliedRules: ['move-negative-modal', 'front-time'],
  });
});

test('signed classifiers are preserved exactly once and bare nouns stay bare', () => {
  assert.deepEqual(translateGlosses(ids('Xe máy', 'Đẹp (vật)')), {
    status: 'translated', text: 'Xe máy đẹp.', appliedRules: [],
  });
  assert.equal(translateGlosses(ids('Cái ghế', 'Đẹp (vật)')).text, 'Cái ghế đẹp.');
  assert.equal(translateGlosses(ids('Mẹ', 'Ăn', 'Quả chuối')).text, 'Mẹ ăn quả chuối.');
  assert.equal(translateGlosses(ids('Chị', 'Đẹp (người)')).text, 'Chị đẹp.');
});

test('a finalized corrected ID renders the selected gloss', () => {
  const turn = Object.freeze(ids('Mẹ', 'Muốn', 'Uống', 'Cà phê'));
  assert.deepEqual(translateGlosses(turn), {
    status: 'translated', text: 'Mẹ muốn uống cà phê.', appliedRules: [],
  });
});

test('ambiguous or unsupported turns keep every gloss in input order', () => {
  const fixtures: [string[], string][] = [
    [['Mẹ', 'Có', 'Khỏe'], 'Mẹ có khỏe'],
    [['Năm', 'Xe máy'], 'Năm xe máy'],
    [['Mẹ', 'Không cho', 'Ăn', 'Phở'], 'Mẹ không cho ăn phở'],
    [['Mẹ', 'Muốn', 'Uống', 'Cà phê', 'Không nên'], 'Mẹ muốn uống cà phê không nên'],
    [['Mẹ', 'Uống', 'Cà phê', 'Không cần', 'Không nên'], 'Mẹ uống cà phê không cần không nên'],
    [['Buổi sáng', 'Mẹ', 'Uống', 'Cà phê', 'Buổi tối'], 'Buổi sáng mẹ uống cà phê buổi tối'],
    [['Mẹ', 'Buổi sáng', 'Uống', 'Cà phê'], 'Mẹ buổi sáng uống cà phê'],
    [['Cảm ơn', 'Cảm ơn'], 'Cảm ơn cảm ơn'],
    [['Mẹ', 'Uống', 'Cà phê', 'Em', 'Ăn', 'Phở', 'Buổi sáng'], 'Mẹ uống cà phê em ăn phở buổi sáng'],
    [['Xe máy', 'Đẹp (người)'], 'Xe máy đẹp'],
  ];
  for (const [input, text] of fixtures) {
    assert.deepEqual(translateGlosses(ids(...input)), { status: 'literal', text, appliedRules: [] });
  }
});

test('empty input is literal and invalid IDs suppress partial drafts', () => {
  assert.deepEqual(translateGlosses([]), { status: 'literal', text: '', appliedRules: [] });
  assert.deepEqual(translateGlosses([201, 400, -1, 1.5, NaN, 348]), {
    status: 'invalid', text: '', appliedRules: [], invalidPositions: [1, 2, 3, 4],
  });
});
