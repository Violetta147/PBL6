import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import { once } from 'node:events';

const headers = { origin: 'http://127.0.0.1:3111' };
const account = { name: 'test-owner', password: 'OnlyForTest1234!' };

test.beforeEach(async ({page}) => {
  const state = await (await page.request.get('/api/admin')).json();
  const response = await page.request.post('/api/admin', {headers, data: {
    action: state.setup ? 'setup' : 'login', ...account,
  }});
  expect(response.ok()).toBeTruthy();
});

test('admin manages stored conversations and reflects their counts', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const title = 'Hội thoại từ app hội thoại ' + Date.now();
  const saved = await page.request.post('/api/conversations', {
    headers, data: { text: title, sources: ['keyboard'] },
  });
  expect(saved.status()).toBe(201);
  await page.goto('/admin');
  await expect(page.getByText('Tin nhắn theo ngày')).toBeVisible();
  await expect(page.locator('main').locator('..')).toHaveCSS('background-color', 'rgb(13, 25, 35)');
  await page.getByLabel('Khoảng thời gian').selectOption('30');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.getByLabel('Chuyển trang').selectOption('history');
  await expect(page.getByRole('button', { name: 'Tạo hội thoại' })).toHaveCount(0);
  await page.getByRole('button', { name: title, exact: true }).click();
  await page.getByLabel('Tên hội thoại', { exact: true }).fill('Tên chưa lưu');
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: 'Đóng' }).click();
  await expect(page.getByLabel('Tên hội thoại', { exact: true })).toHaveValue('Tên chưa lưu');
  await page.getByLabel('Tên hội thoại', { exact: true }).fill(title + ' mới');
  await page.getByRole('button', { name: 'Lưu tên' }).click();
  await expect(page.getByRole('status')).toContainText('Đã đổi tên hội thoại.');
  await page.getByLabel('Tìm tên hội thoại').fill(title);
  await expect(page.getByRole('button', { name: title + ' mới', exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Xuất CSV' }).click();
  expect((await download).suggestedFilename()).toBe('pbl6-hoi-thoai.csv');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Xóa hội thoại' }).click();
  await expect(page.getByText('Không tìm thấy hội thoại phù hợp.')).toBeVisible();
});

test('overview separates Pi reachability from Vision and puts the incident before statistics', async ({ page }) => {
  let state: 'legacy' | 'vision-offline' | 'healthy' | 'unreachable' = 'legacy';
  await page.setViewportSize({ width: 360, height: 800 });
  await page.route('**/api/state', route => {
    if (state === 'unreachable') return route.abort();
    return route.fulfill({ json: {
      running: false, draining: false, capture_fps: 0, last_error: null,
      vision_status: state === 'legacy' ? undefined : state === 'vision-offline' ? 'offline' : 'online',
    } });
  });
  await page.goto('/admin');
  const status = page.getByRole('region', { name: 'Trạng thái thiết bị' });
  const work = page.getByRole('region', { name: 'Việc cần xử lý' });
  const stats = page.getByRole('region', { name: 'Thống kê tin nhắn và hội thoại' });
  await expect(status).toContainText('Đã kết nối');
  await expect(status).toContainText('Chưa xác định');
  await expect(work).toContainText('Chưa có dữ liệu');
  expect((await work.boundingBox())!.y).toBeLessThan((await stats.boundingBox())!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  state = 'vision-offline';
  await expect(work.getByRole('alert')).toContainText('Mất kết nối với Vision');
  await expect(status.getByText('Đã kết nối', { exact: true })).toBeVisible();
  await expect(status.getByText('Mất kết nối', { exact: true })).toBeVisible();

  state = 'healthy';
  await expect(work).toContainText('Chưa phát hiện cảnh báo');

  state = 'unreachable';
  await expect(work.getByRole('alert')).toContainText('Mất kết nối với Raspberry Pi');
  await expect(status).toContainText('Chưa xác định');
  await work.getByRole('link', { name: 'Xem lịch sử & cảnh báo' }).click();
  await expect(page.getByRole('heading', { name: 'Lịch sử & cảnh báo' })).toBeVisible();
});

test('device view renders measured fields and stops polling on request', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/state', route => {
    requests++;
    return route.fulfill({ json: {
      running: true, draining: false, segmenter_state: 'READY', capture_fps: 21,
      pose_fps: 19, queue_depth: 2, utterances: [], last_error: null,
    } });
  });
  await page.goto('/admin');
  await page.getByRole('button', { name: 'Thiết bị', exact: true }).click();
  await expect(page.getByText('Đã kết nối', { exact: true })).toBeVisible();
  await expect(page.getByText('21', { exact: true })).toBeVisible();
  await expect(page.getByText('19', { exact: true })).toBeVisible();
  await page.getByText('Xem số liệu từng lần đo').click();
  await expect(page.getByText(/Camera FPS: 21 · FPS xử lý tư thế: 19/)).toBeVisible();
  await page.getByRole('button', { name: 'Tạm dừng hiển thị' }).click();
  await expect(page.getByText('Đã tạm dừng', { exact: true })).toBeVisible();
  const before = requests;
  await page.getByRole('button', { name: 'Tiếp tục hiển thị' }).click();
  await expect.poll(() => requests).toBeGreaterThan(before);
});

test('a saved sign message feeds the admin sign count', async ({ page }) => {
  const request = page.request;
  const before = await (await request.get('/api/admin/overview')).json();
  const response = await request.post('/api/conversations', {
    headers, data: { text: 'Cái bàn', sources: ['sign'] },
  });
  expect(response.ok()).toBeTruthy();
  const { conversation: saved } = await response.json();
  try {
    const after = await (await request.get('/api/admin/overview')).json();
    expect(after.sources.sign).toBe(before.sources.sign + 1);
    expect(after.days.at(-1).sign).toBe(before.days.at(-1).sign + 1);
  } finally {
    await request.delete('/api/conversations/' + saved.id, {
      headers: { origin: 'http://127.0.0.1:3111' },
    });
  }
});

test('generate and copy a password without submitting the account', async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(navigator,'clipboard',{value:{
    writeText: async (value:string) => { document.body.dataset.copied = value; }
  }}));
  await page.goto('/admin');
  await page.getByRole('button',{name:'Tài khoản quản trị',exact:true}).click();
  await page.reload();
  await page.getByRole('button',{name:'Mời quản trị viên'}).click();
  await page.getByLabel('Tên đăng nhập').fill(account.name);
  await expect(page.getByText(/Đây là tài khoản của bạn/)).toBeVisible();
  await expect(page.getByRole('button',{name:'Gửi lời mời'})).toBeDisabled();
  await expect(page.getByLabel('Gmail người được mời')).toBeVisible();
  await expect(page.locator('form input[type=password]:visible')).toHaveCount(0);
  await page.getByRole('button',{name:'Hủy'}).click();
  await page.getByRole('button',{name:'Nhật ký',exact:true}).click();
  await expect(page.getByText(/Nhật ký · \d+ thao tác/)).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel('Tìm tài khoản')).toBeVisible();
  await page.goto('/admin#invite='+'a'.repeat(64));
  const field = page.getByLabel('Mật khẩu',{exact:true});
  const generate = page.getByRole('button',{name:'Tạo mật khẩu mạnh'});
  await generate.click();
  const first = await field.inputValue();
  expect(first).toMatch(/^[A-Za-z0-9_-]{24}$/);
  await generate.click();
  expect(await field.inputValue()).not.toBe(first);
  await page.getByRole('button',{name:'Sao chép'}).click();
  await expect(page.locator('body')).toHaveAttribute('data-copied',await field.inputValue());
  await expect(page.getByText('Đã sao chép mật khẩu.')).toBeVisible();
  await expect(page.getByLabel('Nhập lại mật khẩu')).toHaveValue('');
});

test('mobile account list, recovery menu and navigation',async ({page})=>{
  await page.goto('/admin#accounts');
  for(const width of [360,390,1280]){
    await page.setViewportSize({width,height:800});
    await expect(page.getByRole('heading',{name:/Tài khoản quản trị ·/})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(width<500) expect(await page.locator('aside').evaluate(el=>el.getBoundingClientRect().height)).toBeLessThan(140);
  }
  await page.getByLabel('Tìm tài khoản').fill('does-not-exist');
  await expect(page.getByText('Không tìm thấy tài khoản phù hợp.')).toBeVisible();
  await page.getByLabel('Tìm tài khoản').clear();
  await expect(page.getByLabel('Lọc quyền')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Mời quản trị viên'})).toBeVisible();
  await expect(page.getByText('Đang hoạt động',{exact:true})).toBeVisible();
  await page.locator('main').getByRole('button',{name:'Liên kết Gmail'}).click();
  await expect(page.getByLabel('Gmail của bạn')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.locator('aside').getByRole('button',{name:'Menu cá nhân'}).click();
  await page.locator('aside').getByRole('button',{name:'Liên kết Gmail'}).click();
  await expect(page.getByRole('dialog',{name:'Liên kết Gmail khôi phục'})).toBeVisible();
  await expect(page.getByLabel('Gmail của bạn')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:/cảnh báo thiết bị/i}).click();
  await expect(page).toHaveURL(/#events$/);
  await page.setViewportSize({width:360,height:800});
  await page.getByLabel('Khoảng thời gian').selectOption('1');
  await expect(page.getByRole('heading',{name:/Cảnh báo đang mở/})).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('Admin accounts, logout, audit, offline alert, recovery and persistent history', async ({ page, request }) => {
  const send = (data: object) => page.request.post('/api/admin', {headers,data});
  expect((await request.get('/api/admin/overview')).status()).toBe(401);
  expect((await request.post('/api/admin', {headers,data:{action:'invite',name:'guest',email:'guest@gmail.com'}})).status()).toBe(401);
  expect((await page.request.post('/api/admin', {headers:{origin:'https://other.example'},data:{action:'invite'}})).status()).toBe(403);
  expect((await send({action:'setup', ...account})).status()).toBe(409);
  const member = {name:'member',password:'SeparateAdmin123!'};
  expect((await send({action:'add',role:'viewer',...member})).status()).toBe(400);
  expect((await send({action:'add',...member})).ok()).toBeTruthy();
  const device = 'http://127.0.0.1:18876';
  const details = async () => (await page.request.get('/api/admin?details=1&device=' + encodeURIComponent(device))).json();
  expect((await send({action:'sample',device,state:'idle'})).status()).toBe(400);
  await expect.poll(async () => (await details()).alerts[0]?.state).toBe('offline');
  let visionStatus = 'offline';
  const m2 = createServer((_req,res) => {
    res.end(JSON.stringify({running:true,capture_fps:24,pose_fps:17,queue_depth:1,
      vision_status: visionStatus, utterances: ['private'], config: { private: true }}));
  });
  m2.listen(18876,'127.0.0.1');
  await once(m2,'listening');
  try {
    await expect.poll(async () => (await details()).alerts[0]?.state, {timeout:10000}).toBe('vision_offline');
    expect((await details()).readings[0]?.camera).toBe(24);
    const live = await (await page.request.get('/api/admin/overview?live')).json();
    expect(live).toMatchObject({ running: true, vision_status: 'offline' });
    expect(live).not.toHaveProperty('utterances');
    expect(live).not.toHaveProperty('config');
    visionStatus = 'online';
    await expect.poll(async () => (await details()).alerts[0]?.resolved, {timeout:10000}).toBeTruthy();
  } finally {
    m2.close();
    m2.closeAllConnections();
  }
  const data = await details();
  expect(data.alerts.some((alert: {resolved:number}) => alert.resolved)).toBeTruthy();
  expect(data.readings.length).toBeGreaterThanOrEqual(2);
  expect((await send({action:'ack',id:data.alerts[0].id})).ok()).toBeTruthy();
  expect((await details()).alerts[0].acknowledged).toBe(account.name);
  expect((await details()).audit.some((item: { event: string }) => item.event === 'Thêm tài khoản')).toBeTruthy();
  await page.goto('/admin');
  await page.getByRole('button',{name:'Menu cá nhân'}).first().click();
  await page.getByRole('button',{name:'Đăng xuất'}).click();
  await expect(page.getByLabel('Tên đăng nhập')).toBeVisible();
  expect((await page.request.get('/api/admin/overview')).status()).toBe(401);
  await page.getByLabel('Tên đăng nhập').fill(member.name);
  await page.getByLabel('Mật khẩu').fill(member.password);
  await page.getByRole('button',{name:'Đăng nhập'}).click();
  await expect(page.getByText('Tin nhắn theo ngày')).toBeVisible();
  await expect(page.getByRole('button',{name:'Tài khoản quản trị',exact:true})).toBeVisible();
  expect((await send({action:'role',name:member.name,role:'viewer'})).status()).toBe(400);
});

  test('Admin sees waiting for Pi data, then real conversation statistics', async ({ page }) => {
    const saved = await page.request.post('/api/conversations', {
      headers, data: { text: 'Mẫu thống kê hội thoại', sources: ['sign'] },
    });
    expect(saved.status()).toBe(201);
    const { conversation } = await saved.json();
    const errors: Error[] = [];
    page.on('pageerror', error => errors.push(error));
    try {
      const unavailable = (route: import('@playwright/test').Route) => route.fulfill({
        json: { device: 'http://127.0.0.1:18876', conversationStatsAvailable: false },
      });
      await page.route('**/api/admin/overview', unavailable);
      await page.route('**/api/state', route => route.fulfill({
        json: { running: false, capture_fps: 0, vision_status: 'online' },
      }));
      await page.goto('/admin');
      const device = page.getByRole('region', { name: 'Trạng thái thiết bị' });
      const waiting = page.getByText('Đang chờ Raspberry Pi đồng bộ dữ liệu hội thoại.');
      const stats = page.getByRole('region', { name: 'Thống kê tin nhắn và hội thoại' });
      const chart = page.getByRole('img', { name: 'Biểu đồ tin nhắn đã lưu theo ngày' });
      await expect(device.getByText('Đã kết nối', { exact: true }).first()).toBeVisible();
      await expect(waiting).toBeVisible();
      await expect(stats).toHaveCount(0);
      await expect(chart).toHaveCount(0);
      const history = page.getByRole('button', { name: 'Hội thoại', exact: true });
      await history.click();
      await expect(waiting).toBeVisible();
      await page.getByRole('button', { name: 'Tổng quan', exact: true }).click();

      await page.unroute('**/api/admin/overview', unavailable);
      await page.getByRole('button', { name: 'Làm mới' }).click();
      await expect(waiting).toHaveCount(0);
      await expect(stats).toBeVisible();
      await expect(chart.locator('[title]').last()).toHaveAttribute('title', /[1-9]\d* từ ký hiệu/);
      await expect(chart).toBeVisible();
      expect(errors).toEqual([]);
    } finally {
      await page.request.post('/api/admin', { headers, data: { action: 'login', ...account } });
      await page.request.delete('/api/conversations/' + conversation.id, { headers });
    }
  });

  test('BI command center cross-filters, drills down to paginated conversations, opens slide-over drawer, and has zero console/404 errors', async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const notFoundUrls: string[] = [];
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on('pageerror', err => pageErrors.push(err.message));
    page.on('response', res => { if (res.status() === 404) notFoundUrls.push(res.url()); });

    const c1 = await (await page.request.post('/api/conversations', {
      headers, data: { text: 'Cho tôi hỏi đường ra bến xe buýt', sources: ['sign'] },
    })).json();
    const c2 = await (await page.request.post('/api/conversations', {
      headers, data: { text: 'Cho một ly cà phê ít đá tính tiền', sources: ['keyboard'] },
    })).json();

    try {
      await page.route('**/api/state', route => route.fulfill({
        json: { running: false, draining: false, capture_fps: 0, vision_status: 'online', last_error: null },
      }));
      await page.goto('/admin');
      await expect(page.getByRole('heading', { name: 'Chủ đề giao tiếp' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Nhịp hoạt động 24 giờ' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Độ sâu hội thoại' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Từ khóa & ý định nổi bật' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Nhận định tự động' })).toBeVisible();

      // Cross-filter by topic and drill down to Conversations
      await page.getByRole('button', { name: /Hỏi đường & di chuyển/ }).click();
      await page.getByRole('button', { name: 'Mở danh sách hội thoại chủ đề này' }).click();
      await expect(page).toHaveURL(/#history$/);
      await expect(page.getByRole('button', { name: 'Cho tôi hỏi đường ra bến xe buýt', exact: true })).toBeVisible();

      // Open slide-over drawer
      await page.getByRole('button', { name: 'Cho tôi hỏi đường ra bến xe buýt', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(page.getByRole('dialog').getByRole('heading', { name: 'Cho tôi hỏi đường ra bến xe buýt' })).toBeVisible();
      await page.getByRole('dialog').getByRole('button', { name: 'Đóng' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);

      // Responsive check at 360px
      await page.setViewportSize({ width: 360, height: 800 });
      await page.getByLabel('Chuyển trang').selectOption('overview');
      await expect(page.getByRole('heading', { name: 'Chủ đề giao tiếp' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(notFoundUrls).toEqual([]);
    } finally {
      await page.request.delete('/api/conversations/' + c1.conversation.id, { headers });
      await page.request.delete('/api/conversations/' + c2.conversation.id, { headers });
    }
  });
