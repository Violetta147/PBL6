import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';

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
  await expect(page.locator('option')).toHaveCount(15);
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
  await expect(page.getByText('2/4 vị trí khớp')).toBeVisible();
  await expect(page.locator('.vc-summary')).toContainText('Mẫu 4 · Máy 3');
  await expect(page.locator('.vc-summary b')).toHaveText('Thiếu 1');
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
  await expect(page.locator('.vc-summary')).toContainText('Mẫu 4 · Máy 5');
  await expect(page.locator('.vc-summary b')).toHaveText('Thừa 1');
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
  await expect(page.locator('.vc-summary')).toContainText('Mẫu 4 · Máy 0');
  await expect(page.locator('.vc-summary b')).toHaveText('Thiếu 4');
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
