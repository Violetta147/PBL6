import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';

test('M2 video to visible sentence', async ({page, request}) => {
  test.skip(!process.env.PBL6_REPLAY_URL, 'Requires a dedicated local M2 test server');
  test.setTimeout(150000);
  const url = process.env.PBL6_REPLAY_URL!;
  expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  await page.addInitScript(base => localStorage.setItem('pbl6.slr.settings.v3', JSON.stringify({slrBaseUrl:base})), url);
  await page.goto('/live');
  await expect(page.getByText('Chưa bắt đầu')).toBeVisible();
  const res = await request.post(url + '/api/session/start', {data:{
    video_path:resolve('../slr-m2/outputs/demo_sequence_vsl400.mp4'), realtime_video:true
  }});
  expect(res.ok()).toBeTruthy();
  await expect(page.locator('h1')).toHaveText('Khăn quàng cổ dài.', {timeout:120000});
  await expect(page.getByText('Dài · Khăn quàng cổ')).toBeVisible();
});

test('continuous signing, speech consent, duplicate and unclear turns', async ({page}) => {
  await page.setViewportSize({width: 360, height: 740});
  await page.addInitScript(() => {
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {value: class {
      constructor(public text:string) {}
    }});
    Object.defineProperty(window, 'speechSynthesis', {value: {
      getVoices: () => [{lang:'vi-VN'}], cancel() {}, speak(u: SpeechSynthesisUtterance) {
        document.body.dataset.spoken = (document.body.dataset.spoken || '') + u.text;
      }
    }});
  });

  let send!: (data: unknown) => void;
  await page.routeWebSocket('**/ws/live', ws => {
    send = data => ws.send(JSON.stringify(data));
    send({type:'snapshot', snapshot:{session_id:'s',running:true,segmenter_state:'READY'}});
  });
  await page.goto('/live');
  await expect(page.getByText('Sẵn sàng ký')).toBeVisible();
  const turn = (id: string, labels: string[], weak=false) => ({
    type:'utterance_ready', session_id:'s', utterance:{utterance_id:id,
      segments:labels.map((label,i)=>({segment_id:id+i,utterance_id:id,raw:{top1_label:label,low_confidence:weak}}))}
  });
  const first = turn('1',['Mẹ','Uống','Sữa']);
  send({type:'gloss_result',gloss:first.utterance.segments[0]});
  await expect(page.locator('h1')).toHaveText('Mẹ');
  send(first);
  await expect(page.locator('h1')).toHaveText('Mẹ uống sữa.');
  await expect(page.locator('body')).not.toHaveAttribute('data-spoken');
  await page.getByText(/Tự đọc/).click();
  const second = turn('2',['Anh','Muốn','Đi','Chợ']);
  send(second);
  send(second);
  send(turn('3',['Cần','Nước'],true));
  await expect(page.getByText(/Có từ chưa chắc/)).toBeVisible();
  send(turn('4',['Cái áo','Bác sĩ']));
  await expect(page.getByText(/Chưa ghép/)).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-spoken','Anh muốn đi chợ.');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('Vietnamese fallback produces audible samples and finishes playback', async ({page}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', {value: {getVoices:()=>[], cancel(){}}});
  });
  await page.routeWebSocket('**/ws/live', ws => {
    ws.send(JSON.stringify({type:'snapshot',snapshot:{running:true,session_id:'s',utterances:[
      {utterance_id:'1',segments:['Dài','Khăn quàng cổ'].map(label=>({raw:{top1_label:label}}))}
    ]}}));
  });
  await page.goto('/live');
  const response = page.waitForResponse(r => r.url().endsWith('/api/live-voice'));
  await page.getByText('Đọc lại').click();
  const result = await response;
  expect(result.status()).toBe(200);
  const bytes = await result.body();
  expect(bytes.length).toBeGreaterThan(22050);
  expect(bytes.some(x=>x!==0)).toBeTruthy();
  await expect(page.getByText('Đang đọc…')).toBeVisible();
  await expect(page.getByText('Đang đọc…')).toBeHidden();
  await expect(page.getByText(/Chưa phát/)).toHaveCount(0);
});
