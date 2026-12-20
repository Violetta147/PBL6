import { test, expect, _electron, type WebSocketRoute } from '@playwright/test';
import { resolve } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fakeKey = 'TEST_NOT_A_REAL_KEY_0123456789';

test('the kiosk confirms sharing for the open conversation and remembers when sharing is turned off', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await page.goto('/');
  const created = await page.evaluate(async () => {
    const response = await fetch('/api/conversations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Ca thử quyền chia sẻ #7' }),
    });
    return response.json();
  });
  await page.getByTestId('history-button').click();
  await page.getByText(created.conversation.title, { exact: true }).click();
  const sharing = page.getByRole('button', { name: /Chia sẻ hội thoại/ });
  await expect(sharing).toHaveAttribute('aria-pressed', 'false');
  page.once('dialog', dialog => dialog.dismiss());
  await sharing.click();
  await expect(sharing).toHaveAttribute('aria-pressed', 'false');
  page.once('dialog', dialog => dialog.accept());
  await sharing.click();
  await expect(sharing).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(sharing).toHaveAttribute('aria-pressed', 'true');
  await sharing.click();
  await expect(sharing).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(sharing).toHaveAttribute('aria-pressed', 'false');
});

test('unclear gloss waits for correction, local gloss draft waits for review, edited sentence is sent', async ({ page }) => {
  const candidate = (label: string, label_id: number, score: number) => ({ label, label_id, score });
  const record = (id: string, top5: ReturnType<typeof candidate>[], low = false) => ({
    segment_id: id, utterance_id: '0', start: 0, movement_start: 0, movement_end: 1, end: 1,
    raw: { top1_label: top5[0].label, top1_id: top5[0].label_id, confidence: top5[0].score, low_confidence: low, top5 },
  });
  const glosses = [record('1', [candidate('Bố', 33, .99)]), record('2', [candidate('Ăn', 378, .4), candidate('Đi', 380, .3), candidate('Uống', 348, .2)], true), record('3', [candidate('Bệnh viện', 32, .99)])];
  let socket: WebSocketRoute;
  await page.routeWebSocket('**/ws/live', ws => {
    socket = ws;
    ws.send(JSON.stringify({ type: 'snapshot', snapshot: { session_id: 'sentence-ui', epoch: 1, running: true, draining: false,
      segmenter_state: 'READY', arms: ['rest', 'rest'], queue_depth: 0, capture_fps: 20, glosses, utterances: [] } }));
  });
  await page.route('**/api/session/glosses/2/candidate', async route => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    expect(route.request().postDataJSON()).toMatchObject({ session_id: 'sentence-ui', label_id: 380, allow_closed: true });
    const corrected = { ...glosses[1], selected_candidate: glosses[1].raw.top5[1] };
    socket.send(JSON.stringify({ type: 'gloss_corrected', session_id: 'sentence-ui', gloss: corrected }));
    await route.fulfill({ headers, json: { gloss: corrected } });
  });
  let generated = 0, sent = 0;
  await page.route('**/api/sign-sentence', route => {
    generated++;
    return route.abort();
  });
  await page.route('**/api/conversations', async route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: [] });
    sent++; const body = route.request().postDataJSON();
    expect(body.text).toBe('Bố muốn đi bệnh viện.'); expect(body.signSentence).toMatchObject({ sourceGlossText: 'Bố Đi Bệnh viện', generatedText: 'Bố đi bệnh viện.', model: 'local-gloss-rules' });
    const now = new Date().toISOString();
    const conversation = { id: 'sentence-conversation', title: body.text, createdAt: now, updatedAt: now, messageCount: 1 };
    await route.fulfill({ status: 201, json: { conversation, message: { id: 'sentence-message', conversationId: conversation.id, createdAt: now, ...body } } });
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Ăn, từ chưa rõ' })).toBeVisible();
  socket!.send(JSON.stringify({ type: 'utterance_ready', utterance: { utterance_id: '0', revision: 1, reason: 'utterance_rest', timestamp: 4, raw_glosses: ['Bố', 'Ăn', 'Bệnh viện'], segments: glosses } }));
  await expect(page.getByTestId('slr-save-message-button')).toBeDisabled();
  expect(generated).toBe(0); expect(sent).toBe(0);
  await page.getByRole('button', { name: 'Đi', exact: true }).click();
  await expect(page.getByTestId('slr-save-message-button')).toBeEnabled();
  expect(generated).toBe(0);
  await page.getByTestId('slr-save-message-button').click();
  const sentence = page.getByTestId('sign-sentence-input');
  await expect(sentence).toHaveValue('Bố đi bệnh viện.');
  await expect(page.getByTestId('message-card')).toHaveCount(0); expect(sent).toBe(0);
  await sentence.fill('Bố muốn đi bệnh viện.');
  await page.getByTestId('sign-sentence-send').click();
  await expect(page.getByTestId('message-text')).toHaveText('Bố muốn đi bệnh viện.');
  expect(generated).toBe(0); expect(sent).toBe(1);
});

for (const close of ['manual', 'rest'] as const) {
  test(`the ${close} draft translates the finalized context-corrected glosses`, async ({ page }) => {
    const record = (segment_id: string, label: string, label_id: number) => ({
      segment_id, utterance_id: '0', start: 0, end: 1,
      raw: { top1_label: label, top1_id: label_id, confidence: .95, low_confidence: false,
        top5: [{ label, label_id, score: .95 }] },
    });
    const glosses = [
      record('1', 'Mẹ', 201), record('2', 'Ăn', 378),
      record('3', 'Cà phê', 69), record('4', 'Buổi sáng', 4),
    ];
    const drinking = { label: 'Uống', label_id: 348, score: .04 };
    glosses[1].raw.top5.push(drinking);
    const corrected = glosses.map(gloss => gloss.segment_id === '2' ? { ...gloss, context_candidate: drinking } : gloss);
    let socket: WebSocketRoute;
    await page.routeWebSocket('**/ws/live', ws => {
      socket = ws;
      ws.send(JSON.stringify({ type: 'snapshot', snapshot: { session_id: 'precision-ui', epoch: 1,
        running: true, draining: false, segmenter_state: 'READY', arms: ['rest', 'rest'],
        queue_depth: 0, glosses, utterances: [] } }));
    });
    if (close === 'manual') {
      await page.route('**/api/session/utterance/finish', route => {
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST',
          'access-control-allow-headers': 'content-type' };
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        return route.fulfill({ headers, json: { ok: true, state: { glosses: corrected } } });
      });
    }
    await page.goto('/');
    const finish = page.getByTestId('slr-save-message-button');
    await expect(finish).toBeEnabled();
    if (close === 'manual') await finish.click();
    else socket!.send(JSON.stringify({ type: 'utterance_ready', utterance: {
      utterance_id: '0', revision: 1, reason: 'utterance_rest', timestamp: 4, segments: corrected,
    } }));
    await expect(page.getByTestId('sign-sentence-input')).toHaveValue('Buổi sáng mẹ uống cà phê.');
    await expect(page.getByTestId('message-card')).toHaveCount(0);
  });
}

test('settings keep sidebar in landscape and top tabs in portrait', async ({ page }, info) => {
  for (const viewport of [{ width: 1024, height: 600 }, { width: 600, height: 1024 }]) {
    await page.setViewportSize(viewport); await page.goto('/');
    await page.getByTestId('settings-button').click();
    await page.getByTestId('settings-tab-slr').click();
    const tabs = page.getByRole('navigation', { name: 'Nhóm cài đặt' });
    const content = page.getByTestId('settings-content');
    const nav = (await tabs.boundingBox())!, main = (await content.boundingBox())!;
    if (viewport.width > viewport.height) expect(nav.x + nav.width).toBeLessThanOrEqual(main.x);
    else expect(nav.y + nav.height).toBeLessThanOrEqual(main.y);
    await expect(page.getByRole('heading', { name: 'Nhà cung cấp AI', exact: true })).toHaveCount(0);
    await expect(page.getByTestId('slr-setting-autosave')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`settings-${viewport.width}.png`) });
  }
});

test('camera uses full portrait width with compact status and server rest timer', async ({ page }, info) => {
  let live: WebSocketRoute | undefined;
  await page.routeWebSocket('**/ws/live', socket => {
    live = socket;
    socket.send(JSON.stringify({ type: 'snapshot', snapshot: {
      session_id: 'status-layout-test', epoch: 1, running: true, draining: false,
      segmenter_state: 'UNKNOWN', arms: [null, null], queue_depth: 0,
      capture_fps: 20, glosses: [], utterances: [],
    } }));
  });
  await page.setViewportSize({ width: 600, height: 1024 });
  await page.goto('/');
  const video = page.getByTestId('slr-video-panel');
  const status = page.getByTestId('slr-status-panel');
  await expect(status).toHaveAttribute('data-state', 'unknown');
  await expect(status).toHaveCSS('background-color', 'rgb(255, 247, 237)');
  await expect(video.getByTestId('slr-user-status')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Nghe lại', exact: true })).toHaveCount(0);
  for (const width of [600, 768]) {
    await page.setViewportSize({ width, height: 1024 });
    const v = (await video.boundingBox())!;
    const s = (await status.boundingBox())!;
    expect(Math.abs(v.width - s.width)).toBeLessThanOrEqual(1);
    expect(v.y + v.height).toBeLessThan(s.y);
    expect(s.height).toBeLessThan(v.height / 2);
    expect(s.x + s.width).toBeLessThanOrEqual(width);
    const dock = (await page.getByTestId('slr-dock').boundingBox())!;
    const conversation = (await page.getByTestId('conversation-area').boundingBox())!;
    expect(conversation.y - (dock.y + dock.height)).toBeCloseTo(8, 0);
  }
  const sendState = (segmenter_state: string, arms: (string | null)[]) => live!.send(JSON.stringify({
    type: 'status', segmenter_state, arms, timestamp: 1, queue_depth: 0, capture_fps: 20,
  }));
  sendState('UNKNOWN', ['rest', 'rest']);
  await expect(status).toHaveAttribute('data-state', 'rest');
  await expect(status).toHaveCSS('background-color', 'rgb(239, 246, 255)');
  sendState('READY', ['rest', 'rest']);
  await expect(status).toHaveAttribute('data-state', 'ready');
  await expect(status).toHaveCSS('background-color', 'rgb(221, 247, 233)');
  live!.send(JSON.stringify({ type: 'status', segmenter_state: 'READY', arms: ['rest', 'rest'], rest_remaining_seconds: 2.1 }));
  await expect(video.getByRole('timer')).toHaveText('Chốt câu sau 3 giây');
  await page.screenshot({ path: info.outputPath('portrait-camera-status.png') });
  sendState('CAPTURING', ['active', 'rest']);
  await expect(video.getByRole('timer')).toHaveCount(0);
  await page.setViewportSize({ width: 1024, height: 600 });
  const v = (await video.boundingBox())!;
  const s = (await status.boundingBox())!;
  expect(v.y + v.height).toBeLessThan(s.y);
  await expect(page.getByTestId('slr-dock-stop')).toBeInViewport();
});

test('conversation Read button speaks the displayed message in Vietnamese', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', { value: {
      cancel() {}, getVoices: () => [],
      speak(u: SpeechSynthesisUtterance) {
        (window as unknown as { spoken: unknown }).spoken = { text: u.text, lang: u.lang };
      },
    } });
  });
  const now = new Date().toISOString();
  const conversation = { id: 'read-test', title: 'Tin nhắn', createdAt: now, updatedAt: now, messageCount: 1 };
  await page.route('**/api/conversations', route => route.fulfill({ json: [conversation] }));
  await page.route('**/api/conversations/read-test', route => route.fulfill({ json: { conversation,
    messages: [{ id: 'read-message', conversationId: conversation.id, text: 'Tôi cần hỗ trợ.', createdAt: now, sources: ['keyboard'] }],
  } }));
  await page.goto('/');
  await page.getByTestId('history-button').click();
  await page.getByTestId('history-item-read-test').click();
  await page.getByTestId('message-read-button').click();
  expect(await page.evaluate(() => (window as unknown as { spoken: unknown }).spoken))
    .toEqual({ text: 'Tôi cần hỗ trợ.', lang: 'vi-VN' });
});

test('portrait settings tabs and signing camera use the full width', async ({ page }) => {
  await page.routeWebSocket('**/ws/live', (socket) => {
    socket.send(JSON.stringify({
      type: 'snapshot',
      snapshot: {
        session_id: 'portrait-test', epoch: 1, running: true, draining: false,
        segmenter_state: 'READY', arms: ['rest', 'rest'], queue_depth: 0,
        capture_fps: 20, glosses: [], utterances: [],
      },
    }));
  });
  await page.setViewportSize({ width: 600, height: 1024 });
  await page.goto('/');
  const dock = page.getByTestId('slr-dock');
  const conversation = page.getByTestId('conversation-area');
  await expect(dock).toBeVisible();
  await expect(dock.getByRole('img')).toHaveCSS('object-fit', 'contain');

  for (const width of [360, 600, 768]) {
    await page.setViewportSize({ width, height: 1024 });
    const cameraBox = (await dock.boundingBox())!;
    const conversationBox = (await conversation.boundingBox())!;
    expect(cameraBox.width).toBe(width);
    expect(cameraBox.y + cameraBox.height).toBeLessThanOrEqual(conversationBox.y);
    await expect(page.getByTestId('slr-toggle-button')).toBeInViewport();
    await expect(page.getByTestId('composer')).toHaveCount(0);

    await page.getByTestId('settings-button').click();
    const settings = page.getByTestId('settings-content');
    const tabs = await Promise.all(['stt', 'slr', 'history'].map((tab) =>
      page.getByTestId(`settings-tab-${tab}`).boundingBox()));
    const settingsBox = (await settings.boundingBox())!;
    expect(tabs).toHaveLength(3);
    expect(tabs[0]!.y).toBe(tabs[2]!.y);
    expect(tabs[0]!.x).toBeLessThan(tabs[1]!.x);
    expect(tabs[1]!.x).toBeLessThan(tabs[2]!.x);
    expect(tabs[2]!.y + tabs[2]!.height).toBeLessThan(settingsBox.y);
    expect(settingsBox.width).toBe(width);
    await page.getByTestId('settings-tab-slr').click();
    await expect(page.getByTestId('settings-tab-slr')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('settings-back-button').click();
  }

  await page.setViewportSize({ width: 1024, height: 600 });
  const wideDock = (await dock.boundingBox())!;
  const wideConversation = (await conversation.boundingBox())!;
  expect(wideDock.x + wideDock.width).toBeLessThanOrEqual(wideConversation.x);
});

test('Companion can correct an earlier unclear gloss and sync the choice to Pi', async ({ context, page }) => {
  const candidate = (label: string, label_id: number, score: number) => ({ label, label_id, score });
  const gloss = (segment_id: string, top5: ReturnType<typeof candidate>[]) => ({
    segment_id, utterance_id: '0', start: 0, movement_start: 0, movement_end: 1, end: 1,
    raw: {
      top1_label: top5[0].label, top1_id: top5[0].label_id, confidence: top5[0].score,
      low_confidence: true, top5,
    },
  });
  const first = gloss('1', [candidate('Cái bàn', 1, 0.42), candidate('Cái ghế', 2, 0.31), candidate('Cái tủ', 3, 0.16)]);
  const second = gloss('2', [candidate('Bơi lội', 4, 0.42), candidate('Đi bộ', 5, 0.33), candidate('Chạy', 6, 0.11)]);
  const corrected = { ...first, selected_candidate: first.raw.top5[1] };
  const sockets: WebSocketRoute[] = [];
  await context.routeWebSocket('**/ws/live', (socket) => {
    sockets.push(socket);
    socket.send(JSON.stringify({
      type: 'snapshot',
      snapshot: {
        session_id: 'sign-test', epoch: 1, running: true, draining: false,
        segmenter_state: 'READY', arms: ['rest', 'rest'], queue_depth: 0,
        capture_fps: 20, glosses: [first, second], utterances: [],
      },
    }));
  });
  await context.route('**/api/session/glosses/1/candidate', async (route) => {
    const headers = {
      'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST',
      'access-control-allow-headers': 'content-type',
    };
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }
    expect(route.request().postDataJSON()).toMatchObject({ session_id: 'sign-test', label_id: 2 });
    for (const socket of sockets) {
      socket.send(JSON.stringify({ type: 'gloss_corrected', session_id: 'sign-test', gloss: corrected }));
    }
    await route.fulfill({ headers, json: { gloss: corrected } });
  });
  await page.goto('/');
  const invitation = page.waitForResponse('**/api/companion?action=invite');
  await page.getByTestId('phone-link').click();
  const { url } = await (await invitation).json();
  const companion = await context.newPage();
  await companion.goto('/companion' + new URL(url).hash);
  await expect(companion.getByTestId('mic-button')).toBeVisible();
  await expect(page.getByTestId('pair-qr')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cái bàn, từ chưa rõ' })).toHaveText('Cái bàn');
  const earlier = companion.getByRole('button', { name: 'Cái bàn, từ chưa rõ' });
  const latest = companion.getByRole('button', { name: 'Bơi lội, từ chưa rõ' });
  await latest.click();
  await expect(latest).toHaveAttribute('aria-pressed', 'true');
  await earlier.click();
  await expect(earlier).toHaveAttribute('aria-pressed', 'true');
  await expect(latest).toHaveAttribute('aria-pressed', 'false');
  await companion.getByRole('button', { name: 'Cái ghế', exact: true }).click();
  for (const display of [page, companion]) {
    await expect(display.getByText('Cái ghế', { exact: true })).toBeVisible();
    await expect(display.getByRole('button', { name: 'Cái bàn, từ chưa rõ' })).toHaveCount(0);
  }

  await page.route('**/api/conversations', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const timestamp = new Date().toISOString();
    const conversation = { id: 'sign-conversation', title: 'Ký trực tiếp', createdAt: timestamp, updatedAt: timestamp, messageCount: 1 };
    await route.fulfill({
      status: 201,
      json: {
        conversation,
        message: { id: 'sign-message', conversationId: conversation.id, createdAt: timestamp, ...route.request().postDataJSON() },
      },
    });
  });
  sockets[0].send(JSON.stringify({
    type: 'utterance_ready',
    utterance: { utterance_id: '0', raw_glosses: ['Cái bàn', 'Bơi lội'], segments: [corrected, second] },
  }));
  await expect(page.getByTestId('slr-save-message-button')).toBeDisabled();
  await expect(page.getByTestId('message-card')).toHaveCount(0);
});

test('initial screen displays Header, empty conversation, and composer with signing and no microphone', async ({ page }, info) => {
  await page.goto('/');
  // Header controls
  await expect(page.getByTestId('history-button')).toHaveText('Hội thoại');
  await expect(page.getByTestId('conversation-title-locked')).toHaveCount(0);
  await expect(page.getByTestId('settings-button')).toHaveText('Cài đặt');

  // Composer
  const textarea = page.getByTestId('composer-textarea');
  await expect(textarea).toBeVisible();
  const micButton = page.getByTestId('mic-button');
  await expect(micButton).toHaveCount(0);
  await expect(page.getByTestId('slr-toggle-button')).toBeDisabled();
  const sendButton = page.getByTestId('send-button');
  await expect(sendButton).toBeDisabled();

  // No messages initially
  await expect(page.getByTestId('message-card')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('stage2-initial-screen.png'), fullPage: true });
});

test('typing enables Send and creates a conversation without a header title', async ({ page }, info) => {
  const convFixture = {
    id: 'conv-test-1',
    title: 'Xin chào bạn',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    messageCount: 1,
  };
  const msgFixture = {
    id: 'msg-test-1',
    conversationId: 'conv-test-1',
    text: 'Xin chào bạn',
    createdAt: new Date().toISOString(),
    sources: ['keyboard'],
  };

  await page.route('**/api/conversations', async route => {
    if (route.request().method() === 'POST') {
      const data = route.request().postDataJSON();
      expect(data.text).toBe('Xin chào bạn');
      expect(data.sources).toEqual(['keyboard']);
      return route.fulfill({ status: 201, json: { conversation: convFixture, message: msgFixture } });
    }
    return route.continue();
  });

  await page.goto('/');
  const textarea = page.getByTestId('composer-textarea');
  const sendButton = page.getByTestId('send-button');

  // Type text
  await textarea.fill('Xin chào bạn');
  await expect(sendButton).toBeEnabled();

  // Send message
  await sendButton.click();

  // Textarea cleared
  await expect(textarea).toHaveValue('');
  // Message card rendered
  const messageCard = page.getByTestId('message-card');
  await expect(messageCard).toHaveCount(1);
  await expect(messageCard.getByTestId('message-text')).toHaveText('Xin chào bạn');

  // Conversation names belong to history, not the chat header.
  await expect(page.getByTestId('conversation-title-input')).toHaveCount(0);
  await expect(page.locator('header').first().getByText('Xin chào bạn', { exact: true })).toHaveCount(0);

  await page.screenshot({ path: info.outputPath('stage2-message-sent.png'), fullPage: true });
});

test('send failure preserves composer draft, shows error in composer, and re-enables send', async ({ page }) => {
  await page.route('**/api/conversations', async route => {
    return route.fulfill({ status: 500, json: { error: { code: 'storage_error', message: 'Lỗi máy chủ' } } });
  });

  await page.goto('/');
  const textarea = page.getByTestId('composer-textarea');
  const sendButton = page.getByTestId('send-button');

  await textarea.fill('Tin nhắn thử nghiệm lỗi');
  await sendButton.click();

  // Draft preserved
  await expect(textarea).toHaveValue('Tin nhắn thử nghiệm lỗi');
  // Error notice displayed in composer
  const errorNotice = page.getByTestId('composer-error-notice');
  await expect(errorNotice).toBeVisible();
  await expect(errorNotice).toHaveText('Không gửi được. Hãy thử lại.');

  // Send button re-enabled for retry
  await expect(sendButton).toBeEnabled();

  // Error notice clears on keystroke
  await textarea.type(' thêm');
  await expect(errorNotice).toBeHidden();
});

test('paired phone records locally, reviews and sends to a blank kiosk thread', async ({ page, context }, info) => {
  await page.setViewportSize({width:768,height:988});
  await page.goto('/');
  await page.getByTestId('phone-link').click();
  const code = await page.getByTestId('pair-code').innerText();
  await expect(page.getByTestId('pair-qr')).toBeVisible();
  await page.screenshot({path: info.outputPath('qr-invitation.png')});
  const phone = await context.newPage();
  await phone.setViewportSize({width:360,height:740});
  await phone.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const oscillator = audio.createOscillator();
      const stream = audio.createMediaStreamDestination();
      oscillator.connect(stream);
      oscillator.start();
      return stream.stream;
    };
  });
  let uploads = 0;
  await phone.route('**/api/companion?action=audio', route => {
    uploads++;
    expect(route.request().postDataBuffer()?.includes('RIFF')).toBe(true);
    expect(route.request().headers()['x-pair-token']).toBeTruthy();
    return route.fulfill({json:{text:'Chào bạn'}});
  });
  await phone.goto('/companion');
  await phone.locator('#pin').fill(code);
  await phone.getByRole('button', {name:'Ghép nối'}).click();
  const mic = phone.getByTestId('mic-button');
  await mic.click();
  await phone.getByText('Hủy', {exact:true}).click();
  expect(uploads).toBe(0);
  await mic.click();
  await expect(mic).toContainText('1 giây');
  await mic.click();
  const review = phone.getByLabel('Sửa lời nói');
  await expect(review).toHaveValue('Chào bạn');
  await expect(page.getByTestId('message-card')).toHaveCount(0);
  await review.fill('Chào bạn, bạn cần gì?');
  await phone.getByRole('button', {name:'Gửi tin nhắn'}).click();
  await expect(page.getByTestId('message-text')).toHaveText('Chào bạn, bạn cần gì?');
  await page.getByTestId('composer-textarea').fill('Tôi cần giúp đỡ.');
  await page.getByTestId('send-button').click();
  await expect(phone.getByText('Tôi cần giúp đỡ.')).toBeVisible();
  await expect(page.getByTestId('message-card')).toHaveCount(2);
  const sizes = await page.getByTestId('message-text').evaluateAll(nodes => nodes.map(n => getComputedStyle(n).fontSize));
  expect(sizes).toEqual(['24px','24px']);
  expect(uploads).toBe(1);
  await page.screenshot({path: info.outputPath('kiosk.png')});
  await phone.screenshot({path: info.outputPath('phone.png')});
  await page.getByTestId('phone-link').click();
  await expect(mic).toHaveCount(0);
});

test('companion rejects unauthorized audio, forged origin and reused code', async ({ request }) => {
  const headers = {Origin:'http://127.0.0.1:3111'};
  const route = '/api/companion?action=';
  expect((await request.post(route+'audio', {headers})).status()).toBe(403);
  expect((await request.post(route+'invite', {headers:{Origin:'https://wrong.example'}})).status()).toBe(403);
  const invite = await request.post(route+'invite', {headers,data:{conversationId:null}});
  const {code} = await invite.json();
  const pair = () => request.post(route+'pair',{headers,data:{code}});
  const phone = await pair();
  expect(phone.status()).toBe(200);
  expect((await pair()).status()).toBe(403);
  const audio = await request.post(route+'audio',{headers:{...headers,'x-pair-token':(await phone.json()).token}});
  expect((await audio.json()).error.code).toBe('key_missing');
});

test('chat header has one row without a title in landscape and portrait, while history keeps names', async ({ page }) => {
  const now = new Date().toISOString();
  const conversation = { id: 'header-history-test', title: 'Tên chỉ nằm trong lịch sử', createdAt: now, updatedAt: now, messageCount: 1 };
  const message = { id: 'header-message', conversationId: conversation.id, text: 'Nội dung hội thoại đã lưu', createdAt: now, sources: ['keyboard'] };
  await page.route('**/api/conversations', route => route.fulfill({ json: [conversation] }));
  await page.route('**/api/conversations/header-history-test', route => route.fulfill({ json: { conversation, messages: [message] } }));
  for (const viewport of [{ width: 1024, height: 600 }, { width: 600, height: 1024 }, { width: 768, height: 1024 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    const header = page.locator('header').first();
    await expect(page.getByTestId('conversation-title-locked')).toHaveCount(0);
    await expect(page.getByLabel('Tiêu đề hội thoại')).toHaveCount(0);
    await page.getByTestId('history-button').click();
    const historyItem = page.getByTestId('history-item-header-history-test');
    await expect(historyItem).toContainText(conversation.title);
    await historyItem.click();
    await expect(page.getByTestId('message-text')).toHaveText(message.text);
    await expect(header.getByText(conversation.title, { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('conversation-title-input')).toHaveCount(0);
    const box = (await header.boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(64);
    for (const id of ['history-button', 'phone-link', 'settings-button']) {
      await expect(page.getByTestId(id)).toBeInViewport();
      const button = (await page.getByTestId(id).boundingBox())!;
      expect(button.y + button.height).toBeLessThanOrEqual(box.y + box.height);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test('touchscreen target dimensions 1024x600 has no horizontal overflow and minimum 44px tap targets', async ({ page }, info) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await page.goto('/');

  const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(noOverflow).toBe(true);

  // Tap targets check
  const signingBox = await page.getByTestId('slr-toggle-button').boundingBox();
  expect(signingBox?.height).toBeGreaterThanOrEqual(44);
  expect(signingBox?.width).toBeGreaterThanOrEqual(44);

  const sendBox = await page.getByTestId('send-button').boundingBox();
  expect(sendBox?.height).toBeGreaterThanOrEqual(44);
  expect(sendBox?.width).toBeGreaterThanOrEqual(44);

  const histBox = await page.getByTestId('history-button').boundingBox();
  expect(histBox?.height).toBeGreaterThanOrEqual(44);

  const settBox = await page.getByTestId('settings-button').boundingBox();
  expect(settBox?.height).toBeGreaterThanOrEqual(44);

  await page.screenshot({ path: info.outputPath('stage2-touchscreen-1024x600.png'), fullPage: true });
});

test('the Pi conversation and controls fit above a system keyboard overlay', async ({ page }, info) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await page.addInitScript(() => {
    Object.defineProperty(window.screen, 'height', { value: 600 });
    Object.defineProperty(window, 'electronAPI', {
      value: {
        onScreenKeyboardChange: (listener: (visible: boolean) => void) => {
          const handle = (event: Event) => listener((event as CustomEvent<boolean>).detail);
          window.addEventListener('test:system-keyboard', handle);
          return () => window.removeEventListener('test:system-keyboard', handle);
        },
      },
    });
  });
  await page.goto('/');
  const showKeyboard = (visible: boolean) => page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent('test:system-keyboard', { detail }));
  }, visible);
  const bottom = async (id: string) => {
    const box = await page.getByTestId(id).boundingBox();
    if (!box) throw new Error(`Missing element: ${id}`);
    return box.y + box.height;
  };

  await expect.poll(() => bottom('composer')).toBe(600);
  // The native overlay can open before an earlier HTTP request reports no OSK support.
  const pending = page.waitForRequest('**/api/osk');
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/osk', async route => {
    await delayed;
    await route.fulfill({ json: { supported: false } });
  });
  await page.getByTestId('composer-textarea').fill('Ngày mai chúng ta không có bài kiểm tra.');
  await pending;
  await showKeyboard(true);
  const response = page.waitForResponse('**/api/osk');
  release();
  await (await response).finished();
  await expect(page.getByTestId('osk-button')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => bottom('composer')).toBe(348);
  for (const id of ['composer-textarea', 'slr-toggle-button', 'send-button']) {
    expect(await bottom(id)).toBeLessThanOrEqual(348);
  }
  expect((await page.getByTestId('conversation-area').boundingBox())?.height).toBeGreaterThan(0);
  await expect(page.getByTestId('composer-textarea')).toBeFocused();
  await page.screenshot({ path: info.outputPath('pi-keyboard-overlay-1024x600.png') });

  await page.setViewportSize({ width: 1024, height: 320 });
  await expect.poll(() => bottom('composer')).toBe(320);
  await page.setViewportSize({ width: 1024, height: 600 });
  await showKeyboard(false);
  await expect(page.getByTestId('osk-button')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => bottom('composer')).toBe(600);
});

test('Stage 3 History Drawer opens, shows empty state, closes via 3 methods, and + Hội thoại mới resets draft', async ({ page }, info) => {
  let conversationsFixture: any[] = [];
  await page.route('**/api/conversations*', async (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ status: 200, json: conversationsFixture });
    }
    return route.continue();
  });

  await page.goto('/');

  // 1. Open drawer
  const historyBtn = page.getByTestId('history-button');
  await historyBtn.click();

  const drawer = page.getByTestId('history-drawer');
  await expect(drawer).toBeVisible();

  // Width is 360px on 1024x600
  const drawerBox = await drawer.boundingBox();
  expect(drawerBox?.width).toBe(360);

  // Empty state initially
  const emptyNotice = page.getByTestId('history-empty');
  await expect(emptyNotice).toHaveText('Chưa có hội thoại đã lưu.');

  // Method 1 to close: Close button
  const closeBtn = page.getByTestId('history-drawer-close');
  await closeBtn.click();
  await expect(drawer).toBeHidden();

  // Method 2 to close: Backdrop
  await historyBtn.click();
  await expect(drawer).toBeVisible();
  const backdrop = page.getByTestId('history-drawer-backdrop');
  await backdrop.click({ position: { x: 500, y: 300 } });
  await expect(drawer).toBeHidden();

  // Test "+ Hội thoại mới" with existing draft
  const textarea = page.getByTestId('composer-textarea');
  await textarea.fill('Bản nháp chưa gửi');

  await historyBtn.click();
  await expect(drawer).toBeVisible();

  const newChatBtn = page.getByTestId('new-conversation-button');
  await newChatBtn.click();
  await expect(drawer).toBeHidden();

  // Draft must be discarded per spec
  await expect(textarea).toHaveValue('');
  await expect(page.getByTestId('conversation-title-locked')).toHaveCount(0);

  // Method 3 to close: Select a conversation
  const convA = {
    id: 'conv-a-test',
    title: 'Hội thoại kiểm tra A',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    messageCount: 1,
  };
  const msgA = {
    id: 'msg-a-test',
    conversationId: 'conv-a-test',
    text: 'Nội dung tin nhắn trong A',
    createdAt: new Date().toISOString(),
    sources: ['voice'],
  };

  conversationsFixture = [convA];

  await page.route('**/api/conversations/conv-a-test', async (route) => {
    return route.fulfill({
      status: 200,
      json: { conversation: convA, messages: [msgA] },
    });
  });

  await historyBtn.click();
  await expect(drawer).toBeVisible();

  const itemA = page.getByTestId('history-item-conv-a-test');
  await expect(itemA).toBeVisible();
  await itemA.click();

  // Drawer closes and conversation is loaded
  await expect(drawer).toBeHidden();
  await expect(page.getByTestId('conversation-title-input')).toHaveCount(0);
  await expect(page.getByTestId('message-text')).toHaveText('Nội dung tin nhắn trong A');

  // Test selecting the currently active conversation: draft must be preserved
  await textarea.fill('Bản nháp không được mất khi bấm lại cùng hội thoại');
  await historyBtn.click();
  await expect(drawer).toBeVisible();
  await itemA.click();
  await expect(drawer).toBeHidden();
  await expect(textarea).toHaveValue('Bản nháp không được mất khi bấm lại cùng hội thoại');

  await page.screenshot({ path: info.outputPath('stage3-history-drawer.png'), fullPage: true });
});

test('Stage 3 Settings View: STT validation, dirty detection, unsaved confirmation modal, and save', async ({ page }, info) => {
  const initialSettings = {
    provider: 'deepgram',
    language: 'vi',
    model: 'nova-3',
    timeoutSeconds: 60,
    hasApiKey: false,
    maxRecordSeconds: 120,
    selectedMicrophoneId: 'mic-unplugged-usb',
  };
  await page.route('**/api/settings', async (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ status: 200, json: initialSettings });
    }
    if (route.request().method() === 'PUT') {
      const data = route.request().postDataJSON();
      return route.fulfill({
        status: 200,
        json: { ...initialSettings, ...data },
      });
    }
    return route.continue();
  });

  await page.goto('/');

  // 1. Open settings
  const settingsBtn = page.getByTestId('settings-button');
  await settingsBtn.click();

  const settingsView = page.getByTestId('settings-view');
  await expect(settingsView).toBeVisible();

  // Check STT controls
  await expect(page.getByTestId('settings-mic-select')).toHaveCount(0);

  const maxDurationInput = page.getByTestId('settings-max-duration');
  await expect(maxDurationInput).toHaveValue('120');

  const saveBtn = page.getByTestId('settings-save-button');
  // Initially clean -> save button is disabled
  await expect(saveBtn).toBeDisabled();

  // Test API key invalid format error
  const apiKeyInput = page.getByTestId('settings-api-key');
  await apiKeyInput.fill('short-key');
  const keyError = page.getByTestId('api-key-error');
  await expect(keyError).toBeVisible();
  await expect(keyError).toHaveText('API key phải dài 16–512 ký tự, không chứa khoảng trắng hoặc ký tự điều khiển.');
  await expect(saveBtn).toBeDisabled();
  await apiKeyInput.fill('');
  await expect(keyError).toBeHidden();

  // Validation: enter invalid max duration (> 300)
  await maxDurationInput.fill('400');
  const errorNotice = page.getByTestId('max-duration-error');
  await expect(errorNotice).toBeVisible();
  await expect(errorNotice).toHaveText('Thời lượng thu tối đa phải là số nguyên từ 5 đến 300 giây.');
  await expect(saveBtn).toBeDisabled();

  // Valid edit
  await maxDurationInput.fill('150');
  await expect(errorNotice).toBeHidden();
  await expect(saveBtn).toBeEnabled();

  // Unsaved changes confirmation modal on navigation
  const backBtn = page.getByTestId('settings-back-button');
  await backBtn.click();

  const unsavedModal = page.getByTestId('unsaved-modal');
  await expect(unsavedModal).toBeVisible();
  await expect(unsavedModal).toContainText('Bạn có muốn lưu thay đổi?');

  // Modal: "Ở lại" preserves edits
  const stayBtn = page.getByTestId('unsaved-stay');
  await stayBtn.click();
  await expect(unsavedModal).toBeHidden();
  await expect(settingsView).toBeVisible();
  await expect(maxDurationInput).toHaveValue('150');

  // Save settings via Save button
  await saveBtn.click();
  await expect(page.getByTestId('save-notice')).toHaveText('Đã lưu cài đặt.');
  await expect(saveBtn).toBeDisabled();

  // Return to main view
  await backBtn.click();
  await expect(settingsView).toBeHidden();

  await page.screenshot({ path: info.outputPath('stage3-settings-view.png'), fullPage: true });
});

test('Stage 3 Settings View: draft preservation rule', async ({ page }) => {
  await page.goto('/');

  const textarea = page.getByTestId('composer-textarea');
  await textarea.fill('Câu nháp đang soạn rất quan trọng');

  // Open Settings
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('settings-view')).toBeVisible();

  // Return to conversation
  await page.getByTestId('settings-back-button').click();
  await expect(page.getByTestId('settings-view')).toBeHidden();

  // Draft is preserved!
  await expect(textarea).toHaveValue('Câu nháp đang soạn rất quan trọng');
});

test('Stage 3 Settings View: History management batch delete resets active session if deleted', async ({ page }) => {
  const conv1 = { id: 'c-active', title: 'Hội thoại đang hoạt động', createdAt: '', updatedAt: '', messageCount: 1 };
  const conv2 = { id: 'c-archive', title: 'Hội thoại lưu trữ cũ', createdAt: '', updatedAt: '', messageCount: 1 };

  let currentConversations = [conv1, conv2];
  let batchDeleteCalled = false;

  await page.route('**/api/conversations*', async (route) => {
    return route.fulfill({ status: 200, json: currentConversations });
  });

  await page.route('**/api/conversations/c-active', async (route) => {
    return route.fulfill({
      status: 200,
      json: { conversation: conv1, messages: [{ id: 'm1', conversationId: 'c-active', text: 'Tin nhắn c-active', createdAt: '', sources: ['keyboard'] }] },
    });
  });

  await page.route('**/api/conversations/batch-delete', async (route) => {
    batchDeleteCalled = true;
    const body = route.request().postDataJSON();
    currentConversations = currentConversations.filter((c) => !body.ids.includes(c.id));
    return route.fulfill({ status: 200, json: { deletedCount: body.ids.length } });
  });

  await page.goto('/');

  // Load conv1 as active conversation
  await page.getByTestId('history-button').click();
  await page.getByTestId('history-item-c-active').click();
  await expect(page.getByTestId('message-text')).toHaveText('Tin nhắn c-active');

  // Enter some draft
  const textarea = page.getByTestId('composer-textarea');
  await textarea.fill('Nháp trong c-active');

  // Open Settings and go to History tab
  await page.getByTestId('settings-button').click();
  await page.getByTestId('settings-tab-history').click();

  const historyList = page.getByTestId('history-management-list');
  await expect(historyList).toBeVisible();

  // Select all
  const selectAllBtn = page.getByTestId('history-select-all-button');
  await expect(selectAllBtn).toHaveText('Chọn 2 kết quả');
  await selectAllBtn.click();
  await expect(selectAllBtn).toHaveText('Bỏ chọn tất cả');

  // Batch delete button
  const deleteBtn = page.getByTestId('batch-delete-button');
  await expect(deleteBtn).toHaveText('Xóa 2 hội thoại');
  await deleteBtn.click();
  expect(batchDeleteCalled).toBe(true);

  // Close settings
  await page.getByTestId('settings-back-button').click();

  // Since active conversation was deleted, active session reset to blank and draft cleared!
  await expect(page.getByTestId('conversation-title-locked')).toHaveCount(0);
  await expect(textarea).toHaveValue('');
  await expect(page.getByTestId('message-card')).toHaveCount(0);
});

test('real HTTP rejects cross-origin settings writes and retired kiosk recording endpoints', async ({ request }) => {
  const rejected = await request.put('/api/settings', { headers: { Origin: 'https://other.example' }, data: { apiKey: fakeKey } });
  expect(rejected.status()).toBe(403);
  for (const path of ['/api/transcriptions', '/api/record/start', '/api/record/stop']) {
    const response = await request.post(path, { headers: { Origin: 'http://127.0.0.1:3111' } });
    expect(response.status()).toBe(410);
  }
});

test('real HTTP saves a fixture key, redacts reads and explicitly deletes it without calling STT', async ({ request }) => {
  const headers = { Origin: 'http://127.0.0.1:3111' };
  try {
    const saved = await request.put('/api/settings', { headers, data: { apiKey: fakeKey, model: 'nova-2' } });
    expect(saved.status()).toBe(200);
    expect(await saved.text()).not.toContain(fakeKey);
    const read = await request.get('/api/settings');
    const data = await read.json();
    expect(data.hasApiKey).toBe(true);
    expect(data.model).toBe('nova-2');
    expect(data.language).toBe('vi');
    expect(JSON.stringify(data)).not.toContain(fakeKey);
  } finally {
    const cleared = await request.put('/api/settings', { headers, data: { clearApiKey: true, model: 'nova-3' } });
    expect(cleared.status()).toBe(200);
    expect((await cleared.json()).hasApiKey).toBe(false);
  }
});

test('Electron opens the same local UI with isolated renderer', async ({}, info) => {
  const env: Record<string, string> = Object.fromEntries(
    Object.entries(process.env).filter((item): item is [string, string] => item[1] !== undefined)
  );
  env.PBL6_STT_APP_URL = 'http://127.0.0.1:3111';
  env.PBL6_STT_DESKTOP_DATA_DIR = info.outputPath('electron-profile');
  delete env.ELECTRON_RUN_AS_NODE;
  const desktop = await _electron.launch({ args: [resolve('electron/main.cjs')], env });
  try {
    const window = await desktop.firstWindow();
    await expect(window.getByTestId('conversation-title-locked')).toHaveCount(0);
    const globals = await window.evaluate(() => ({ require: 'require' in window, process: 'process' in window }));
    expect(globals.require).toBe(false);
    expect(globals.process).toBe(false);
    await window.screenshot({ path: info.outputPath('electron-screen.png'), fullPage: true });
  } finally {
    await desktop.close();
  }
});

test('Windows production launcher creates a visible Electron window', async () => {
  test.skip(process.platform !== 'win32', 'Windows window-visibility regression');
  test.setTimeout(60000);
  const directory = await mkdtemp(join(tmpdir(), 'pbl6-visible-desktop-'));
  const child = spawn(process.execPath, ['scripts/desktop.mjs'], {
    cwd: process.cwd(),
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      PBL6_STT_PORT: '3112',
      PBL6_STT_CONFIG_DIR: join(directory, 'config'),
      PBL6_STT_DESKTOP_DATA_DIR: join(directory, 'profile'),
      NEXT_TELEMETRY_DISABLED: '1',
    },
  });
  try {
    await expect
      .poll(
        async () => {
          if (child.exitCode !== null) return `launcher exited ${child.exitCode}`;
          const script = `$items = Get-CimInstance Win32_Process -Filter \"ParentProcessId = ${child.pid}\" | Where-Object { $_.Name -eq 'electron.exe' }; foreach ($item in $items) { $p = Get-Process -Id $item.ProcessId -ErrorAction SilentlyContinue; if ($p.MainWindowHandle -ne 0) { $p.MainWindowTitle } }`;
          return execFileSync(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-Command', script],
            { encoding: 'utf8', windowsHide: true }
          ).trim();
        },
        { timeout: 45000, intervals: [500, 1000] }
      )
      .toBe('PBL6 · Hội thoại');
  } finally {
    if (child.pid && child.exitCode === null) {
      try {
        execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } catch {}
    }
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('private companion landing, QR replay and revocation, and email opt-in settings', async ({page,context}, info) => {
  await page.setViewportSize({width:1024,height:600});
  await page.goto('/');
  await page.getByTestId('settings-button').click();
  await page.getByTestId('settings-tab-phone').click();
  await expect(page.getByLabel('Tự động gửi lời mời qua email')).not.toBeChecked();
  await expect(page.getByText('Cần cấu hình tên miền', {exact:false})).toBeVisible();
  await page.screenshot({path:info.outputPath('invite-settings.png')});
  await page.getByTestId('settings-back-button').click();
  const invitation = page.waitForResponse('**/api/companion?action=invite');
  await page.getByTestId('phone-link').click();
  const {url} = await (await invitation).json();
  const qr=page.getByTestId('pair-qr');
  await expect(qr).toBeInViewport();
  await page.screenshot({path:info.outputPath('invite-dialog.png')});
  const phone = await context.newPage();
  const leaks: string[]=[];
  phone.on('request', r=>{if(r.url().includes('/api/conversations') || r.url().includes('join=')) leaks.push(r.url())});
  phone.on('websocket',ws=>leaks.push(ws.url()));
  await phone.goto('/companion');
  await expect(phone.getByTestId('mic-button')).toHaveCount(0);
  await expect(phone.getByText('Lịch sử')).toHaveCount(0);
  await phone.goto('/companion'+new URL(url).hash);
  await expect(phone.getByTestId('mic-button')).toBeVisible();
  expect(new URL(phone.url()).hash).toBe('');
  const other = await context.newPage();
  await other.goto('/companion'+new URL(url).hash);
  await expect(other.getByRole('alert').filter({hasText:'Hãy ghép lại'})).toBeVisible();
  await expect(other.getByTestId('mic-button')).toHaveCount(0);
  await expect(qr).toHaveCount(0);
  await page.getByTestId('history-button').click();
  await page.getByTestId('new-conversation-button').click();
  await expect(phone.getByTestId('mic-button')).toHaveCount(0);
  expect(leaks).toEqual([]);
});

test('automatic mode sends a single invitation per new conversation without blocking typing', async ({page}) => {
  let sent=0;
  await page.route('**/api/companion?action=invite', async route => {
    const data=route.request().postDataJSON();
    expect(data.automatic).toBe(true);
    const response=await route.fetch({postData:{...data,automatic:false}});
    await route.fulfill({json:{...await response.json(),email:true}});
  });
  await page.route('**/api/companion?action=email',route=>{
    sent++;
    return route.fulfill({json:{accepted:true}});
  });
  await page.goto('/');
  expect(sent).toBe(0);
  await page.getByTestId('history-button').click();
  await page.getByTestId('new-conversation-button').click();
  await expect.poll(()=>sent).toBe(1);
  await expect(page.getByTestId('pair-qr')).toHaveCount(0);
  await page.getByTestId('composer-textarea').fill('Chào bạn');
  await page.getByTestId('send-button').click();
  await expect(page.getByTestId('message-text')).toHaveText('Chào bạn');
  expect(sent).toBe(1);
  await page.getByTestId('history-button').click();
  await page.getByTestId('new-conversation-button').click();
  await expect.poll(()=>sent).toBe(2);
});
