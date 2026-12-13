import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { liveSentence } from '../src/lib/liveSentence';

const labels = JSON.parse(readFileSync('../slr-m2/models/checkpoints/sl_gcn_bone_07b/07b_bone_seed42/label_map.json','utf8'));
const cases: [string[], string | null][] = [
  [['Dài','Khăn quàng cổ'],'Khăn quàng cổ dài.'],
  [['Mẹ','Uống','Sữa'],'Mẹ uống sữa.'],
  [['Anh','Uống','Sữa'],'Anh uống sữa.'],
  [['Em','Không cần','Nước'],'Em không cần nước.'],
  [['Chị','Muốn','Đi','Chợ'],'Chị muốn đi chợ.'],
  [['Cần','Giúp đỡ'],'Cần giúp đỡ.'],
  [['Xin lỗi'],'Xin lỗi.'],
  [['Uống','Nước'],null],
  [['Mẹ','Uống'],null],
  [['Em','Không cần','Nước','Sữa'],null],
  [['Bác sĩ','Cái áo'],null],
  [[],null],
];
for (const [input, expected] of cases) test('live ' + JSON.stringify(input), () => {
  for (const label of input) assert.ok(Object.hasOwn(labels,label), label);
  assert.equal(liveSentence(input),expected);
});
