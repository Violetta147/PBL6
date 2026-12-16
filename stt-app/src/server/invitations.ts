import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from './errors';
import { settingsDirectory } from './settings';

export const PUBLIC_ORIGIN = 'https://join.vohoangminh.site';
export const publicEnabled = () => process.env.PBL6_PUBLIC_COMPANION === '1';
export const invitationOrigin = () => publicEnabled() ? PUBLIC_ORIGIN :
  process.env.PBL6_LAN_ORIGIN || 'https://pi.local:8443';

type Preferences = { enabled: boolean; recipient: string };
const path = () => join(settingsDirectory(), 'companion.json');
function validate(value: Preferences): Preferences {
  if (typeof value?.enabled !== 'boolean' || typeof value.recipient !== 'string' ||
      value.recipient.length > 254 || ((value.enabled || value.recipient) &&
      !/^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(value.recipient))) {
    throw new AppError('recipient', 'Hãy nhập một địa chỉ email hợp lệ.');
  }
  return { enabled: value.enabled, recipient: value.recipient };
}

export function mailReady() {
  return publicEnabled() && /^[0-9a-f]{32}$/i.test(process.env.PBL6_CF_ACCOUNT_ID || '') &&
    Boolean(process.env.PBL6_CF_EMAIL_TOKEN);
}

export async function preferences(): Promise<Preferences> {
  try { return validate(JSON.parse(await readFile(path(), 'utf8'))); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { enabled: false, recipient: '' };
    throw new AppError('preferences', 'Không đọc được cài đặt Đồng hành.', 500);
  }
}

export async function savePreferences(value: Preferences) {
  const next = validate(value);
  if (next.enabled && !mailReady()) throw new AppError('email_setup', 'Cần cấu hình Cloudflare trên Pi trước khi bật email.');
  await mkdir(settingsDirectory(), { recursive: true, mode: 0o700 });
  const tmp = path() + '.' + randomUUID();
  await writeFile(tmp, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
  await rename(tmp, path());
  return next;
}

let nextSend = 0;
const recent: number[] = [];
export async function sendInvitation(recipient: string, url?: string) {
  if (!mailReady()) throw new AppError('email_setup', 'Chưa cấu hình email trên Pi.', 409);
  const now = Date.now();
  while (recent.length && recent[0] <= now - 3600000) recent.shift();
  if (now < nextSend || recent.length >= 20)
    throw new AppError('limit', 'Tối đa 1 email mỗi 30 giây và 20 email mỗi giờ. Bạn vẫn có thể dùng mã QR.', 429);
  nextSend = now + 30000;
  recent.push(now);
  try {
    const response = await fetch('https://api.cloudflare.com/client/v4/accounts/' +
      process.env.PBL6_CF_ACCOUNT_ID + '/email/sending/send', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(9000),
      headers: { Authorization: 'Bearer ' + process.env.PBL6_CF_EMAIL_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'invite@vohoangminh.site', to: recipient,
        subject: url ? 'Lời mời tham gia hội thoại PBL6' : 'Kiểm tra email Đồng hành PBL6',
        text: url ? 'Mở liên kết trên điện thoại để tham gia hội thoại trên PBL6.\n\n' + url +
          '\n\nLiên kết dùng một lần, hết hạn 5 phút sau khi tạo. Không chuyển tiếp liên kết này. Nếu bạn không chờ lời mời, hãy bỏ qua email.' :
          'Email thử từ Đồng hành PBL6. Thư này không cấp quyền truy cập hội thoại.',
      }),
    });
    const data = await response.json();
    const accepted = [data.result?.delivered, data.result?.queued].some(a =>
      Array.isArray(a) && a.some(v => typeof v === 'string' && v.toLowerCase() === recipient.toLowerCase()));
    if (!response.ok || !data.success || !accepted) throw Error();
  } catch {
    throw new AppError('delivery', 'Chưa xác nhận được việc gửi email. Hãy kiểm tra Cloudflare hoặc dùng mã QR.', 502);
  }
}
