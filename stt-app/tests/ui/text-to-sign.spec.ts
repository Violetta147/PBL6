import { expect, test, type Page, type BrowserContext } from '@playwright/test';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const fixture = process.env.PBL6_TEXT_TO_SIGN_TEST_DIR;
test.skip(process.env.PBL6_TEXT_TO_SIGN !== '1' || !fixture, 'Run with the dedicated synthetic media directory');
test.use({ viewport: { width: 1024, height: 600 } });
test.setTimeout(45000);

async function setup(kiosk: Page, context: BrowserContext) {
  await kiosk.goto('/');
  await kiosk.getByTestId('phone-link').click();
  const code = await kiosk.getByTestId('pair-code').innerText();
  const phone = await context.newPage();
  await phone.goto('/companion');
  await phone.locator('#pin').fill(code);
  await phone.getByRole('button', { name: 'Ghép nối' }).click();
  await expect(phone.getByRole('button', { name: 'Nhập tin nhắn' })).toBeVisible();
  return phone;
}

async function typeAndSend(phone: Page, message: string, send = true) {
  await phone.getByRole('button', { name: 'Nhập tin nhắn', exact: true }).click();
  await phone.getByRole('textbox', { name: 'Nhập tin nhắn' }).fill(message);
  if (send) await phone.getByRole('button', { name: 'Gửi tin nhắn' }).click();
}

test.beforeEach(async ({ page }) => {
  // Generate signed-looking placeholders from a canvas. This uses only color and digits.
  await page.goto('/');
  const ids = [35, 36, 107, 169, 348, 285, 128];
  const clips = await page.evaluate(async ids => {
    if (!MediaRecorder.isTypeSupported('video/mp4')) throw Error('Chromium requires MediaRecorder MP4 support');
    const canvas = document.createElement('canvas');
    canvas.width = 200; canvas.height = 150;
    const drawing = canvas.getContext('2d')!;
    const stream = canvas.captureStream(12);
    try {
      const clips = [];
      for (const id of ids) {
        const recorder = new MediaRecorder(stream, { mimeType: 'video/mp4' });
        const chunks: Blob[] = [];
        const done = new Promise<Blob[]>(resolve => { recorder.onstop = () => resolve(chunks); });
        recorder.ondataavailable = e => chunks.push(e.data);
        recorder.start();
        const timer = setInterval(() => {
          drawing.fillStyle = id % 2 ? 'teal' : '#294070';
          drawing.fillRect(0, 0, 200, 150);
          drawing.fillStyle = '#fff';
          drawing.font = '44px sans-serif';
          drawing.fillText(String(id), 40, 97);
        }, 84);
        await new Promise(r => setTimeout(r, 1200));
        clearInterval(timer);
        recorder.stop();
        clips.push(Array.from(new Uint8Array(await new Blob(await done).arrayBuffer())));
      }
      return clips;
    } finally { stream.getTracks().forEach(track => track.stop()); }
  }, ids);
  await mkdir(fixture!, { recursive: true });
  await writeFile(join(fixture!, 'sources.json'), JSON.stringify(Object.fromEntries(ids.map(id => [id, String(id).padStart(6,'0')]))));
  await Promise.all(ids.map((id, index) => writeFile(join(fixture!, id + '.mp4'), Buffer.from(clips[index]))));
});

test('typed draft stays local, then one message autoplays four clips and supports pause, slow motion and replay', async ({ page, context }) => {
  const phone = await setup(page, context);
  const phoneVideo: string[] = [];
  phone.on('request', request => { if (request.url().includes('/video-comparison/clip') || request.url().includes('/api/text-to-sign')) phoneVideo.push(request.url()); });
  const stage = page.getByTestId('sign-playback');
  await typeAndSend(phone, 'Em muốn uống sữa.', false);
  await expect(stage).toHaveCount(0);
  await expect(page.getByTestId('message-card')).toHaveCount(0);
  await phone.getByRole('button', { name: 'Gửi tin nhắn' }).click();
  await expect(stage).toBeVisible();
  await expect(page.getByTestId('sign-playback-text')).toHaveText('Em muốn uống sữa.');
  await expect(stage.locator('video:not([hidden])')).toHaveAttribute('aria-label', 'Em');
  await expect.poll(() => stage.locator('video:not([hidden])').evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
  await stage.getByRole('button', { name: 'Tạm dừng' }).click();
  await stage.getByRole('button', { name: 'Phát chậm' }).click();
  await expect.poll(() => stage.locator('video:not([hidden])').evaluate((v: HTMLVideoElement) => v.playbackRate)).toBe(.75);
  await typeAndSend(phone, 'cao');
  await expect(phone.getByRole('button', { name: 'Cao (đồ vật)', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cao (đồ vật)', exact: true })).toHaveCount(0);
  await phone.getByRole('button', { name: 'Cao (đồ vật)', exact: true }).click();
  await expect(page.getByTestId('sign-playback-text')).toHaveText('Em muốn uống sữa.');
  await stage.getByRole('button', { name: 'Phát tốc độ bình thường' }).click();
  await stage.getByRole('button', { name: 'Phát', exact: true }).click();
  await expect(page.getByTestId('sign-playback-progress')).toContainText('2/4');
  await expect(page.getByTestId('sign-playback-progress')).toContainText('3/4');
  await expect(page.getByTestId('sign-playback-progress')).toContainText('4/4');
  await expect(page.getByTestId('sign-playback-text')).toHaveText('cao');
  await expect(stage.locator('video:not([hidden])')).toHaveAttribute('aria-label', 'Cao (đồ vật)');
  await expect(stage).toHaveCount(0);
  await expect(page.getByTestId('message-card')).toHaveCount(2);
  await page.getByRole('button', { name: 'Xem lại ký hiệu' }).first().click();
  await expect(page.getByTestId('sign-playback-progress')).toContainText('1/4');
  await stage.getByRole('button', { name: 'Đóng video' }).click();
  await expect(page.getByTestId('message-card')).toHaveCount(2);
  expect(phoneVideo).toEqual([]);
});

test('missing footage and unchecked meaning can only be sent after explicit text-only confirmation', async ({ page, context }) => {
  const phone = await setup(page, context);
  await typeAndSend(phone, 'cao');
  await expect(phone.getByRole('button', { name: 'Cao (người)' })).toBeVisible();
  await phone.getByRole('textbox', { name: 'Nhập tin nhắn' }).fill('Em không muốn uống sữa.');
  await expect(phone.getByRole('button', { name: 'Cao (người)' })).toHaveCount(0);
  await phone.getByRole('button', { name: 'Gửi tin nhắn' }).click();
  await expect(phone.getByRole('button', { name: 'Xác nhận chỉ gửi chữ' })).toBeVisible();
  await expect(page.getByTestId('message-card')).toHaveCount(0);
  await phone.getByRole('button', { name: 'Xác nhận chỉ gửi chữ' }).click();
  await expect(page.getByTestId('message-card')).toHaveCount(1);
  await expect(page.getByText('Tin chỉ có văn bản')).toBeVisible();
  await expect(page.getByTestId('sign-playback')).toHaveCount(0);

  await rm(join(fixture!, '285.mp4'));
  await typeAndSend(phone, 'Em muốn uống sữa.');
  await expect(phone.getByText(/Thiếu video đã kiểm kê/)).toBeVisible();
  await expect(page.getByTestId('message-card')).toHaveCount(1);
});

test('autoplay rejection, broken clip and playback error notification preserve the message', async ({ page, context }) => {
  const phone = await setup(page, context);
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    let first = true;
    HTMLMediaElement.prototype.play = function () {
      if (this instanceof HTMLVideoElement && first) {
        first = false;
        return Promise.reject(new DOMException('Fixture', 'NotAllowedError'));
      }
      return play.call(this);
    };
  });
  const stage = page.getByTestId('sign-playback');
  await typeAndSend(phone, 'Sữa');
  await stage.getByRole('button', { name: 'Bắt đầu phát video' }).click();
  await expect(stage).toHaveCount(0);
  await expect(page.getByTestId('message-card')).toHaveCount(1);
  await page.route('**/video-comparison/clip?id=285', route => route.fulfill({ status: 404 }));
  await page.getByRole('button', { name: 'Xem lại ký hiệu' }).click();
  await expect(stage.getByRole('alert')).toContainText('Chưa phát được video');
  await expect(phone.getByText(/Kiosk báo chưa phát được video/)).toBeVisible();
  await page.unroute('**/video-comparison/clip?id=285');
  await stage.getByRole('button', { name: 'Thử lại' }).click();
  await expect(stage).toHaveCount(0);
  await expect(page.getByTestId('message-card')).toHaveCount(1);
});

test('receiving during signing waits, and new conversation cancels playback', async ({ page, context }) => {
  const state = { session_id: 'test-text-to-sign', epoch: 1, running: false, draining: false,
    segmenter_state: 'READY', arms: ['rest', 'rest'], queue_depth: 0, capture_fps: 20, glosses: [], utterances: [] };
  await page.routeWebSocket('**/ws/live', ws => ws.send(JSON.stringify({ type: 'snapshot', snapshot: state })));
  await page.route('**/api/session/*', route => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type',
      'Access-Control-Allow-Methods': 'POST,OPTIONS' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    return route.fulfill({ headers: cors, json: { state: { ...state, running: route.request().url().endsWith('/start') } } });
  });
  const phone = await setup(page, context);
  await page.getByRole('button', { name: 'Bắt đầu nhận dạng ký hiệu' }).click();
  await expect(page.getByTestId('slr-dock-stop')).toBeVisible();
  const stage = page.getByTestId('sign-playback');
  await typeAndSend(phone, 'Em muốn uống sữa.');
  await expect(page.getByTestId('message-text')).toHaveText('Em muốn uống sữa.');
  await expect(stage).toHaveCount(0);
  await page.getByTestId('slr-dock-stop').click();
  await expect(stage).toBeVisible();
  await page.getByRole('button', { name: 'Mở danh sách hội thoại' }).click();
  await page.getByTestId('new-conversation-button').click();
  await expect(stage).toHaveCount(0);
  await expect(page.getByTestId('message-card')).toHaveCount(0);
});

test('hay plays immediately and tuyệt keeps its spelling confirmation', async ({page, context}) => {
  const phone = await setup(page, context);
  await typeAndSend(phone, 'Quá hay quá tuyệt vời Quá đã');
  await expect(phone.getByRole('button', {name: 'Xác nhận đánh vần'})).toHaveCount(6);
  await expect(phone.getByRole('button', {name: 'Xác nhận chỉ gửi chữ'})).toBeVisible();
  await expect(phone.getByText('Hay (khen)')).toHaveCount(0);
});
