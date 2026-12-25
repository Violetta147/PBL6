import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import { randomUUID } from 'node:crypto';

function turn(uid: string, length = 3) {
  const words = [['Mẹ', 201], ['Uống', 348], ['Cà phê', 69]] as const;
  return { utterance_id: uid, reason: 'utterance_rest', segments: words.slice(0, length).map(([label, label_id], i) => ({
    segment_id: uid + '-' + i, utterance_id: uid, start: i, end: i + 1,
    raw: { top1_label: label, top1_id: label_id, confidence: .95, low_confidence: i === 1,
      top5: [{ label, label_id, score: .95 }] },
  })) };
}

async function connect(page: Page) {
  let socket: WebSocketRoute;
  const initial = { session_id: randomUUID(), running: true, epoch: 1, draining: false,
    segmenter_state: 'READY', arms: ['rest', 'rest'], queue_depth: 0, glosses: [], utterances: [] };
  await page.routeWebSocket('**/ws/live', ws => {
    socket = ws;
    ws.send(JSON.stringify({ type: 'snapshot', snapshot: initial }));
  });
  await page.goto('/');
  await expect(page.getByTestId('live-signing-card')).toBeVisible();
  return {
    incomplete() {
      socket.send(JSON.stringify({ type: 'segment_incomplete', session_id: initial.session_id,
        segment: { segment_id: '35', reason: 'vision_request_failed' } }));
    },
    reject(reason: string, session_id: string = initial.session_id) {
      socket.send(JSON.stringify({ type: 'segment_rejected', session_id, segment: { segment_id: '1', reason } }));
    },
    sign(t: ReturnType<typeof turn>) {
      for (const gloss of t.segments) socket.send(JSON.stringify({ type: 'gloss_result', gloss }));
    },
    close(t: ReturnType<typeof turn>) { socket.send(JSON.stringify({ type: 'utterance_ready', utterance: t })); },
    stop(t: ReturnType<typeof turn>) {
      socket.send(JSON.stringify({ type: 'session_stopped', snapshot: {
        ...initial, running: false, glosses: t.segments, utterances: [t],
      }}));
    },
  };
}

test('rejected signs prompt a retry without adding a word', async ({ page }) => {
  const live = await connect(page);
  const hint = page.getByTestId('slr-retry');
  live.reject('low_confidence', 'stale-session');
  live.reject('no_activity');
  await expect(hint).toHaveCount(0);
  live.reject('hand_tracking_loss');
  await expect(hint).toContainText('Giữ hai tay');
  live.reject('narrow_margin');
  await expect(hint).toContainText('Vui lòng ký lại');
  live.incomplete();
  await expect(hint).toContainText('ký hiệu #35 sau khi thử lại');
  await expect(hint).toContainText('Vui lòng ký lại');
  await expect(page.getByTestId('message-text')).toHaveCount(0);
  live.sign(turn('1', 1));
  await expect(hint).toHaveCount(0);
  await expect(page.getByTestId('live-signing-card')).toContainText('Mẹ');
});

test('live signing and subsequent messages continue while translations finish out of order', async ({ page }, info) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  const pending: (() => void)[] = [];
  const spokenTexts: string[] = [];
  await page.route('**/api/tts', async route => {
    const body = route.request().postDataJSON() as { text?: string };
    if (body?.text) spokenTexts.push(body.text);
    return route.fulfill({ status: 503, json: { error: { message: 'test_fallback' } } });
  });
  await page.route('**/api/companion?action=translate', async route => {
    const { conversationId, messageId } = route.request().postDataJSON();
    const n = pending.length;
    await new Promise<void>(resolve => pending.push(resolve));
    return route.fulfill({ json: { conversationId, id: messageId, createdAt: new Date().toISOString(),
      text: n ? 'Mẹ uống cà phê.' : 'Mẹ uống cà phê rồi.', sources: ['sign'],
      signTurn: { key: 'turn-' + n, status: 'translated', warnings: [] } } });
  });
  const live = await connect(page);
  const first = turn('1'), second = turn('2');
  const card = page.getByTestId('live-signing-card');
  const messages = page.getByTestId('message-text');
  live.sign(first);
  await expect(card).toContainText('Uống');
  expect(pending).toHaveLength(0);
  live.close(first);
  live.close(first);
  await expect.poll(() => pending.length).toBe(1);
  await expect(messages).toHaveText(['Mẹ Uống Cà phê']);
  await expect(page.getByTestId('message-read-button')).toHaveCount(0);
  await expect(page.getByTestId('translation-status')).toHaveText('Đang dịch…');
  await expect(card).not.toContainText('Uống');
  live.sign(second);
  await expect(card).toContainText('Mẹ');
  await page.screenshot({ path: info.outputPath('next-turn-while-translating.png') });
  live.close(second);
  await expect.poll(() => pending.length).toBe(2);
  const ids = () => page.getByTestId('message-card').evaluateAll(nodes => nodes.map(n => n.getAttribute('data-message-id')));
  const before = await ids();
  pending[1]();
  await expect(messages).toHaveText(['Mẹ Uống Cà phê', 'Mẹ uống cà phê.']);
  pending[0]();
  await expect(messages).toHaveText(['Mẹ uống cà phê rồi.', 'Mẹ uống cà phê.']);
  expect(await ids()).toEqual(before);
  await expect(page.getByTestId('translation-status')).toHaveCount(0);
  await expect.poll(() => spokenTexts).toEqual(['Mẹ uống cà phê.', 'Mẹ uống cà phê rồi.']);
});

test('stop snapshot, duplicate events and save retry preserve short turns once without ViT5', async ({ page }) => {
  let attempts = 0, translations = 0;
  await page.route('**/api/companion?action=turn', async route => {
    const saved = await route.fetch();
    if (++attempts === 1) return route.abort();
    return route.fulfill({ response: saved });
  });
  await page.route('**/api/companion?action=translate', route => { translations++; return route.abort(); });
  const live = await connect(page);
  const first = turn('1', 1), second = turn('2', 2);
  live.close(first);
  live.sign(second);
  live.stop(second);
  live.stop(second);
  await expect(page.getByTestId('message-text')).toHaveText(['Mẹ', 'Mẹ Uống']);
  await expect.poll(() => attempts).toBe(3);
  await expect(page.getByText(/Chưa lưu được lượt ký/)).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('message-text')).toHaveText(['Mẹ', 'Mẹ Uống']);
  expect(translations).toBe(0);
});
