import { expect, test, type WebSocketRoute } from '@playwright/test';

for (const fallback of [false, true]) {
  test(`finalized corrected IDs produce an editable ${fallback ? 'fallback' : 'ViT5'} draft`, async ({ page }) => {
    const record = (segment_id: string, label: string, label_id: number) => ({
      segment_id, utterance_id: '0', start: 0, end: 1,
      raw: { top1_label: label, top1_id: label_id, confidence: .95, low_confidence: false,
        top5: [{ label, label_id, score: .95 }] },
    });
    const glosses = [record('1', 'Mẹ', 201), record('2', 'Ăn', 378), record('3', 'Cà phê', 69)];
    const drinking = { label: 'Uống', label_id: 348, score: .04 };
    glosses[1].raw.top5.push(drinking);
    const corrected = [glosses[0], { ...glosses[1], context_candidate: drinking }, glosses[2]];
    let socket: WebSocketRoute | undefined;
    await page.routeWebSocket('**/ws/live', ws => {
      socket = ws;
      ws.send(JSON.stringify({ type: 'snapshot', snapshot: { session_id: 'vit5-ui', epoch: 1,
        running: true, draining: false, segmenter_state: 'READY', arms: ['rest', 'rest'],
        queue_depth: 0, glosses, utterances: [] } }));
    });
    let requested = 0;
    await page.route('**/api/sign-translation', route => {
      requested++;
      expect(route.request().postDataJSON()).toEqual({ ids: [201, 348, 69] });
      return route.fulfill({ json: fallback ? { status: 'abstain' } :
        { status: 'translated', text: 'Buổi sáng, mẹ uống cà phê.', warnings: ['extra-time'] } });
    });
    await page.goto('/');
    await expect(page.getByTestId('slr-save-message-button')).toBeEnabled();
    expect(requested).toBe(0);
    socket!.send(JSON.stringify({ type: 'utterance_ready', utterance: {
      utterance_id: '0', revision: 1, reason: 'utterance_rest', timestamp: 4, segments: corrected,
    } }));
    const input = page.getByTestId('sign-sentence-input');
    await expect(input).toHaveValue(fallback ? 'Mẹ uống cà phê.' : 'Buổi sáng, mẹ uống cà phê.');
    await expect(page.getByText(fallback ? /ViT5 không tạo câu/ : /thêm hoặc lặp mốc thời gian/)).toBeVisible();
    await expect(page.getByTestId('message-card')).toHaveCount(0);
    await input.fill('Mẹ muốn uống cà phê.');
    await expect(input).toHaveValue('Mẹ muốn uống cà phê.');
    expect(requested).toBe(1);
  });
}
