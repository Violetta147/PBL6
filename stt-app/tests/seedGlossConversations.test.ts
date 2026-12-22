import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { MessageSource } from '../src/contracts';
import { generateGlossConversation, TOPICS, translateGlossIds } from '../scripts/seed-gloss-conversations.mjs';
import { appendMessage, createConversationWithFirstMessage } from '../src/server/storage';

test('400-gloss generator creates valid Vietnamese sentences across all 5 BI topics', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pbl6-seed-'));
  const prevDir = process.env.PBL6_STT_DATA_DIR;
  process.env.PBL6_STT_DATA_DIR = dir;
  t.after(async () => {
    if (prevDir === undefined) delete process.env.PBL6_STT_DATA_DIR;
    else process.env.PBL6_STT_DATA_DIR = prevDir;
    await rm(dir, { recursive: true, force: true });
  });

  for (const topic of TOPICS) {
    for (let i = 0; i < 5; i++) {
      const conv = generateGlossConversation(topic);
      assert.equal(conv.topicId, topic);
      assert.ok(conv.turns.length >= 2);
      const [first, ...rest] = conv.turns;
      assert.ok('signGlosses' in first && 'signSentence' in first);
      const ids = first.signGlosses.map((g: { labelId: number }) => g.labelId);
      assert.ok(ids.every((id: number) => Number.isInteger(id) && id >= 0 && id < 400));
      assert.equal(translateGlossIds(ids).status, 'translated');

      const created = await createConversationWithFirstMessage(
        first.text,
        first.sources as MessageSource[],
        first.signGlosses,
        first.signSentence
      );
      for (const msg of rest) {
        const glosses = 'signGlosses' in msg ? msg.signGlosses : undefined;
        const sentence = 'signSentence' in msg ? msg.signSentence : undefined;
        await appendMessage(created.conversation.id, msg.text, msg.sources as MessageSource[], glosses, sentence);
      }
    }
  }
});
