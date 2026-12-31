import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const directory = resolve('.local/viesign-kiosk-test');
const vocabulary = resolve(process.env.PBL6_VSL400_DIR || '.local/vsl400');
test.skip(process.env.PBL6_TEXT_TO_SIGN !== '1' ||
  resolve(process.env.PBL6_TEXT_TO_SIGN_DIR ?? '.') !== directory, 'Requires the local QIPEDC test catalog');
test.use({ viewport: { width: 1024, height: 600 } });

test('Companion sends known names and mixed text, and kiosk plays each clip in order', async ({ page, context }) => {
  test.setTimeout(100_000);
  await page.goto('/');
  await page.getByTestId('phone-link').click();
  const code = await page.getByTestId('pair-code').innerText();
  const phone = await context.newPage();
  const phoneClips: string[] = [];
  phone.on('request', request => {
    if (request.url().includes('/api/text-to-sign?key=')) phoneClips.push(request.url());
  });
  await phone.goto('/companion');
  await phone.locator('#pin').fill(code);
  await phone.getByRole('button', { name: 'Ghép nối' }).click();
  const stage = page.getByTestId('sign-playback');
  for (const [name, files] of [
    ['Khoa', ['abc_k', 'abc_h', 'abc_o', 'abc_a']],
    ['Hà Nội', ['abc_h', 'abc_a', 'tone_huyen', 'abc_n', 'abc_oo', 'abc_i', 'tone_nang']],
    ['Em uống sữa đậu.', ['107', '348', '285', 'abc_dd', 'abc_aa', 'abc_u', 'tone_nang']],
  ] as const) {
    await phone.getByRole('button', { name: 'Nhập tin nhắn', exact: true }).click();
    await phone.getByRole('textbox', { name: 'Nhập tin nhắn' }).fill(name);
    await phone.getByRole('button', { name: 'Gửi tin nhắn' }).click();
    await expect(page.getByTestId('sign-playback-text')).toHaveText(name, { timeout: 10000 });
    for (const [index, file] of files.entries()) {
      await expect(page.getByTestId('sign-playback-progress')).toContainText(`${index + 1}/${files.length}`);
      const root = /^\d+$/.test(file) ? vocabulary : directory;
      const expected = createHash('sha256').update(await readFile(resolve(root, file + '.mp4'))).digest('hex');
      await expect.poll(() => stage.locator('video:not([hidden])').evaluate(async (v: HTMLVideoElement) => {
        if (!v.currentTime || v.paused || !v.videoWidth) return '';
        const video = await (await fetch(v.currentSrc)).arrayBuffer();
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', video));
        return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
      })).toBe(expected);
    }
    await expect(stage).toHaveCount(0, { timeout: 10000 });
  }
  expect(phoneClips).toEqual([]);
  await expect(page.getByTestId('message-card')).toHaveCount(3);
});
