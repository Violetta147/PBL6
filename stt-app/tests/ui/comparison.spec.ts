import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function makeSyntheticVideo(): { bytes: Buffer; contentType: string } {
  const dir = mkdtempSync(join(tmpdir(), 'pbl6-vc-'));
  try {
    const outPath = join(dir, 'sample.mp4');
    const ffmpeg = existsSync('C:\\ffmpeg\\bin\\ffmpeg.exe') ? 'C:\\ffmpeg\\bin\\ffmpeg.exe' : 'ffmpeg';
    execFileSync(ffmpeg, [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=0x19334c:s=320x240:r=25:d=5',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25',
      '-movflags', '+faststart', outPath,
    ]);
    return { bytes: readFileSync(outPath), contentType: 'video/mp4' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test.use({ viewport: { width: 1024, height: 600 } });

test('Lite previews, signs and compares raw output without translation', async ({ page }) => {
  const session = { session_id: 'test-1', comparison: true, running: true, draining: false,
    segmenter_state: 'READY', arms: ['rest', 'rest'], glosses: [], queue_depth: 0 };
  const requests: string[] = [];
  let labels = ['Mẹ', 'Uống', 'Trà'];
  const hasClips = existsSync('.local/vsl400/201.mp4');
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.port !== '8765' && !url.pathname.startsWith('/api/')) return route.continue();
    requests.push(url.pathname);
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (url.pathname === '/video_feed') return route.fulfill({ headers, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"/>' });
    const glosses = labels.map(top1_label => ({ raw: { top1_label }, selected_candidate: {label:'Anh'} }));
    return route.fulfill({ headers, json: url.pathname.endsWith('/stop') ? { ...session, running: false, glosses } : session });
  });
  await page.goto('/video-comparison');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const feed = page.locator('img[src$="video_feed"]');
  await expect(page.locator('select option')).toHaveCount(15);
  await expect(feed).toHaveCount(0);
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight);
  if (hasClips) {
    await expect.poll(() => page.locator('video[data-current=true]').first().evaluate((v: HTMLVideoElement) => v.currentTime), {timeout: 12000}).toBeGreaterThan(.1);
    await button('Tạm dừng').click();
    await button('Tốc độ 1 lần').click();
    await expect(button('Tốc độ 0.5 lần')).toBeVisible();
    await page.screenshot({ path: '.local/preview.png' });
  }
  expect(await fits()).toBe(true);
  await button('Bắt đầu ký').click();
  await expect(feed).toBeVisible();
  await expect(page.locator('video')).toHaveCount(0);
  await button('Kết thúc ký').click();
  await expect(feed).toHaveCount(0);
  const scrubber = page.getByRole('slider', { name: 'Tua cả câu' });
  await expect(page.getByRole('slider')).toHaveCount(1);
  await scrubber.fill('1500');
  await expect(page.locator('[aria-current=step] button')).toContainText('Cần');
  await expect(scrubber).toHaveAttribute('aria-valuetext', 'Đoạn 2/4 · Cần · 50%');
  await scrubber.press('End');
  await expect(page.locator('[aria-current=step] button')).toContainText('Nước');
  await button('Phát riêng Cần').click();
  await expect(page.getByText('Không có kết quả')).toBeVisible();
  if (hasClips) {
    await expect(page.locator('.vc-loading')).toHaveCount(0);
    await page.screenshot({ path: '.local/missing.png' });
  }
  await button('Phát riêng Nước').click();
  await expect(page.locator('.vc-pair strong')).toHaveText(['Nước','Trà']);
  if (hasClips) {
    const pair = page.locator('video[data-current=true]');
    await expect.poll(() => pair.evaluateAll(nodes => nodes.filter(v => (v as HTMLVideoElement).currentTime > .15).length)).toBe(2);
    await button('Tạm dừng').click();
    const pos = await pair.evaluateAll(nodes => nodes.map(v => (v as HTMLVideoElement).currentTime / (v as HTMLVideoElement).duration));
    expect(Math.abs(pos[0] - pos[1])).toBeLessThan(.1);
    await page.screenshot({ path: '.local/result.png' });
  }
  expect(await fits()).toBe(true);
  labels = ['Mẹ', 'Cần', 'Em', 'Uống', 'Nước'];
  await button('Ký lại').click();
  await button('Kết thúc ký').click();
  await button('Phát riêng Em').click();
  await expect(page.getByText('Ngoài câu mẫu')).toBeVisible();
  await expect(page.locator('.vc-slot[data-gap]')).toHaveCount(1);
  if (hasClips) {
    await expect(page.locator('.vc-loading')).toHaveCount(0);
    await page.screenshot({ path: '.local/extra.png' });
  }
  await button('Ký hiệu sau').click();
  await expect(page.locator('.vc-pair strong')).toHaveText(['Uống', 'Uống']);
  labels = [];
  await button('Ký lại').click();
  await button('Kết thúc ký').click();
  await expect(page.locator('.vc-slot[data-gap]')).toHaveCount(4);
  expect(await fits()).toBe(true);
  await button('Câu tiếp').click();
  await expect(page.locator('select')).toHaveValue('1');
  await button('Câu ngẫu nhiên').click();
  await expect(page.locator('select')).not.toHaveValue('1');
  expect(requests).not.toContain('/api/sign-translation');
  expect(requests).not.toContain('/api/companion');
});

test('full sentence advances, single sign replay stops, and camera failures allow retry', async ({page}) => {
  await page.route('**/api/comparison/start*', r => r.fulfill({
    status: 409, headers: { 'Access-Control-Allow-Origin': '*' }
  }));
  await page.goto('/video-comparison');
  await page.getByRole('combobox').selectOption('6');
  await expect(page.locator('[aria-current=step] button')).toHaveText('Đắng', {timeout: 12000});
  await page.getByRole('button', {name: 'Phát riêng Cà phê'}).click();
  await expect(page.getByRole('button', {name: 'Phát lại', exact: true})).toBeVisible({timeout: 10000});
  await expect(page.locator('[aria-current=step] button')).toHaveText('Cà phê');
  await page.getByRole('button', {name: 'Bắt đầu ký'}).click();
  await expect(page.getByText('Camera đang bận hoặc phiên ký đã thay đổi.')).toBeVisible();
  await expect(page.getByRole('button', {name: 'Bắt đầu ký'})).toBeEnabled();
  await expect(page.locator('img[src$="video_feed"]')).toHaveCount(0);
});

test('right pane plays real recorded signer video synced to M1 segment timestamps and falls back on error', async ({ page }) => {
  const video = makeSyntheticVideo();
  const baseSession = {
    session_id: 'test-real-1',
    comparison: true,
    running: true,
    draining: false,
    segmenter_state: 'READY',
    arms: ['rest', 'rest'],
    glosses: [],
    queue_depth: 0,
  };
  let videoStatus: 'pending' | 'ready' | 'error' = 'pending';
  let isRunning = false;
  let currentGlosses = [
    { raw: { top1_label: 'Mẹ' }, start: 0.2, end: 1.4 },
    { raw: { top1_label: 'Uống' }, start: 1.8, end: 3.0 },
    { raw: { top1_label: 'Trà' }, start: 3.2, end: 4.4 },
  ];
  let statePolls = 0;

  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.port !== '8765') return route.continue();
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (url.pathname === '/video_feed') {
      return route.fulfill({ headers, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"/>' });
    }
    if (url.pathname === '/api/comparison/video') {
      return route.fulfill({ headers, contentType: video.contentType, body: video.bytes });
    }
    if (url.pathname.endsWith('/start')) {
      isRunning = true;
      return route.fulfill({ headers, json: { ...baseSession, running: true } });
    }
    if (url.pathname.endsWith('/stop')) {
      isRunning = false;
      return route.fulfill({
        headers,
        json: {
          ...baseSession,
          running: false,
          glosses: currentGlosses,
          comparison_video: {
            session_id: baseSession.session_id,
            status: videoStatus,
            ...(videoStatus === 'ready' ? { url: `/api/comparison/video?session_id=${baseSession.session_id}`, media_type: video.contentType } : {}),
          },
        },
      });
    }
    if (url.pathname === '/api/state') {
      if (isRunning) {
        return route.fulfill({ headers, json: { ...baseSession, running: true } });
      }
      statePolls += 1;
      if (statePolls >= 2 && videoStatus === 'pending') videoStatus = 'ready';
      return route.fulfill({
        headers,
        json: {
          ...baseSession,
          running: false,
          glosses: currentGlosses,
          comparison_video: {
            session_id: baseSession.session_id,
            status: videoStatus,
            ...(videoStatus === 'ready' ? { url: `/api/comparison/video?session_id=${baseSession.session_id}`, media_type: video.contentType } : {}),
          },
        },
      });
    }
    return route.fulfill({ headers, json: baseSession });
  });

  await page.goto('/video-comparison');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Bắt đầu ký').click();
  await button('Kết thúc ký').click();

  await expect(page.getByText('Đang xuất video vừa ký…')).toBeVisible();
  await expect(page.getByText('Video vừa ký', { exact: true })).toBeVisible();

  const realVideo = page.locator('.vc-pair .vc-pane').nth(1).locator('video');
  await expect(realVideo).toHaveAttribute('data-current', 'true', { timeout: 10000 });
  await expect(realVideo).toHaveAttribute('data-start', '0.2');
  await expect(realVideo).toHaveAttribute('data-end', '1.4');
  await expect.poll(() => realVideo.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 10000 }).toBeGreaterThanOrEqual(2);
  await expect.poll(() => realVideo.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10000 }).toBeGreaterThanOrEqual(0.2);

  await button('Phát riêng Cần').click();
  await expect(page.getByText('Không có kết quả')).toBeVisible();
  await expect(realVideo).toHaveAttribute('data-current', 'false');
  await expect(realVideo).toHaveAttribute('aria-hidden', 'true');
  await expect.poll(() => realVideo.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);

  await button('Phát riêng Nước').click();
  await expect(page.locator('.vc-pair strong')).toHaveText(['Nước', 'Trà']);
  await expect(realVideo).toHaveAttribute('data-current', 'true');
  await expect(realVideo).toHaveAttribute('data-start', '3.2');
  await expect(realVideo).toHaveAttribute('data-end', '4.4');

  const scrubber = page.getByRole('slider', { name: 'Tua cả câu' });
  await scrubber.fill('3500');
  await expect.poll(async () => realVideo.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(3.55);
  await expect.poll(async () => realVideo.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeLessThan(4.05);

  currentGlosses = [
    { raw: { top1_label: 'Mẹ' }, start: 0.2, end: 1.0 },
    { raw: { top1_label: 'Cần' }, start: 1.1, end: 1.5 },
    { raw: { top1_label: 'Em' }, start: 1.5, end: 2.5 },
    { raw: { top1_label: 'Uống' }, start: 2.6, end: 3.4 },
    { raw: { top1_label: 'Nước' }, start: 3.5, end: 4.3 },
  ];
  videoStatus = 'ready';
  statePolls = 0;
  await button('Ký lại').click();
  await button('Kết thúc ký').click();
  await button('Phát riêng Em').click();
  await expect(page.getByText('Ngoài câu mẫu')).toBeVisible();
  await expect(realVideo).toHaveAttribute('data-current', 'true');
  await expect(realVideo).toHaveAttribute('data-start', '1.5');
  await expect(realVideo).toHaveAttribute('data-end', '2.5');

  videoStatus = 'error';
  await button('Ký lại').click();
  await button('Kết thúc ký').click();
  await expect(page.getByText('Dự đoán của mô hình')).toBeVisible();
});
