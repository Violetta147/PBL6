import {createHash, randomBytes, randomInt, scrypt} from 'node:crypto';
import {promisify} from 'node:util';
import {createTransport} from 'nodemailer';
import {audit, credentials, database} from './admin';
import {AppError} from './errors';

const digest = (s:string) => createHash('sha256').update(s).digest('hex');
const ttl = 15 * 60000;
export function saveEmail(actor:string, name:string, address:unknown) {
  const email = typeof address === 'string' ? address.trim().toLowerCase() : '';
  const db = database();
  if (!/^[a-z0-9._+-]{1,64}@gmail\.com$/.test(email) || !db.prepare('SELECT 1 FROM users WHERE name=?').get(name))
    throw new AppError('address','Kiểm tra lại tài khoản và địa chỉ Gmail.');
  db.prepare('INSERT OR REPLACE INTO recovery(name,email) VALUES(?,?)').run(name,email);
  audit(actor,'Cập nhật Gmail khôi phục',name);
}

export function mailReady() {
  return Boolean(process.env.PBL6_GMAIL_USER && process.env.PBL6_GMAIL_PASSWORD &&
    /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(process.env.PBL6_FUNNEL_HOST ?? ''));
}

async function deliver(to:string,subject:string,text:string) {
  const user = process.env.PBL6_GMAIL_USER!;
  const sender = createTransport({host:'smtp.gmail.com',port:465,secure:true,
    connectionTimeout:10000, greetingTimeout:10000, socketTimeout:15000,
    auth:{user,pass:process.env.PBL6_GMAIL_PASSWORD}});
  await sender.sendMail({from:user,to,subject:'PBL6 · '+subject,text});
}

async function mail(to:string,link:string) {
  await deliver(to,'Đặt lại mật khẩu','Mở liên kết sau để đặt mật khẩu mới cho Web Admin PBL6. Liên kết dùng một lần trong 15 phút.\n\n'+link+
      '\n\nNếu bạn không yêu cầu, hãy bỏ qua thư này. Không chuyển tiếp liên kết.');
}

export async function requestReset(name:string, team:boolean, send=mail) {
  const db = database();
  const now = Date.now();
  const row = db.prepare('SELECT email,role FROM recovery JOIN users USING(name) WHERE name=?').get(name);
  if (!row || (team && row.role !== 'viewer')) return;
  const code = randomBytes(32).toString('hex');
  const key = digest(code);
  if (!db.prepare('UPDATE recovery SET digest=?,sent=? WHERE name=? AND (sent IS NULL OR sent<=?)')
    .run(key,now,name,now-60000).changes) return;
  const origin = row.role === 'admin' ? 'http://127.0.0.1:3310' : 'https://' + process.env.PBL6_FUNNEL_HOST;
  try {
    await send(String(row.email),origin+'/admin#reset='+code);
    audit(name,'Đã gửi liên kết đặt lại mật khẩu');
  } catch {
    db.prepare('UPDATE recovery SET digest=NULL WHERE digest=?').run(key);
    audit(name,'Gửi thư đặt lại mật khẩu thất bại');
  }
}

export async function resetPassword(code:unknown,password:unknown,team:boolean) {
  const invalid = new AppError('link','Liên kết không hợp lệ hoặc đã hết hạn. Hãy yêu cầu liên kết mới.');
  if (typeof code !== 'string' || !/^[a-f0-9]{64}$/.test(code)) throw invalid;
  if (typeof password !== 'string' || password.length<10 || password.length>128)
    throw new AppError('password','Mật khẩu dài 10–128 ký tự.');
  const db = database();
  const lookup = db.prepare('SELECT name,role FROM recovery JOIN users USING(name) WHERE digest=? AND sent>?');
  const check = () => {
    const row = lookup.get(digest(code),Date.now()-ttl);
    if (!row || (team && row.role !== 'viewer')) throw invalid;
    return String(row.name);
  };
  check();
  const salt = randomBytes(16).toString('hex');
  const key = await promisify(scrypt)(password,salt,64) as Buffer;
  db.exec('BEGIN IMMEDIATE');
  try {
    const name = check();
    db.prepare('UPDATE users SET salt=?,secret=? WHERE name=?').run(salt,key,name);
    db.prepare('UPDATE recovery SET digest=NULL WHERE name=?').run(name);
    db.prepare('DELETE FROM sessions WHERE name=?').run(name);
    db.prepare('DELETE FROM email_checks WHERE name=?').run(name);
    audit(name,'Đã đặt lại mật khẩu');
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

function addressOf(value:unknown) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!/^[a-z0-9._+-]{1,64}@gmail\.com$/.test(email))
    throw new AppError('email','Hãy nhập đúng địa chỉ Gmail.');
  return email;
}

export async function invite(actor:string,name:string,address:unknown,send=deliver) {
  const db=database();
  const email=addressOf(address);
  if (!/^[a-z0-9._-]{3,40}$/.test(name)) throw new AppError('name','Tên gồm 3–40 ký tự Latin, số, dấu chấm, gạch ngang hoặc gạch dưới.');
  if (db.prepare('SELECT 1 FROM users WHERE name=?').get(name)) throw new AppError('exists','Tên đã có tài khoản.');
  const code=randomBytes(32).toString('hex');
  const link='https://'+process.env.PBL6_FUNNEL_HOST+'/admin#invite='+code;
  db.prepare('INSERT OR REPLACE INTO invites VALUES(?,?,?,?)').run(name,email,digest(code),Date.now()+86400000);
  try {
    await send(email,'Mời tham gia Web Admin','Tên đăng nhập của bạn là '+name+'. Mở liên kết để tự đặt mật khẩu trong 24 giờ.\n\n'+link+'\n\nKhông chuyển tiếp thư này.');
  } catch {
    db.prepare('DELETE FROM invites WHERE digest=?').run(digest(code));
    throw new AppError('send','Gửi lời mời thất bại. Hãy thử lại.',502);
  }
  audit(actor,'Gửi lời mời',name);
}

export async function activate(code:unknown,password:unknown) {
  const invalid=new AppError('link','Lời mời đã hết hạn hoặc không còn hiệu lực.');
  if (typeof code!=='string'||!/^[a-f0-9]{64}$/.test(code)) throw invalid;
  if (typeof password!=='string'||password.length<10||password.length>128)
    throw new AppError('password','Mật khẩu dài 10–128 ký tự.');
  const db=database();
  const query=db.prepare('SELECT name,email FROM invites WHERE digest=? AND expires>?');
  if (!query.get(digest(code),Date.now())) throw invalid;
  const salt=randomBytes(16).toString('hex');
  const key=await promisify(scrypt)(password,salt,64) as Buffer;
  db.exec('BEGIN IMMEDIATE');
  try {
    const row=query.get(digest(code),Date.now());
    if (!row || !db.prepare("INSERT OR IGNORE INTO users VALUES(?,'viewer',?,?)").run(row.name,salt,key).changes) throw invalid;
    db.prepare('INSERT INTO recovery(name,email) VALUES(?,?)').run(row.name,row.email);
    db.prepare('DELETE FROM invites WHERE name=?').run(row.name);
    audit(String(row.name),'Kích hoạt tài khoản');
    db.exec('COMMIT');
    return String(row.name);
  } catch(e) {db.exec('ROLLBACK');throw e;}
}

export async function startChange(name:string,address:unknown,password:string,send=deliver) {
  const email=addressOf(address);
  await credentials(name,password,'login','viewer');
  await sendCode(name,email,send);
}

export async function resendChange(name:string,address:unknown,send=deliver) {
  const email=addressOf(address);
  const row=database().prepare('SELECT expires FROM email_checks WHERE name=? AND email=?').get(name,email);
  if(!row || Number(row.expires)<Date.now()-60000)
    throw new AppError('expired','Hãy nhập lại Gmail và mật khẩu để nhận mã mới.');
  await sendCode(name,email,send);
}

async function sendCode(name:string,email:string,send:typeof deliver) {
  const db=database();
  const code=String(randomInt(10000000,100000000));
  const now=Date.now();
  const expires=now+600000;
  if (!db.prepare(`INSERT INTO email_checks VALUES(?,?,?,?,5) ON CONFLICT(name) DO UPDATE SET
    email=excluded.email,digest=excluded.digest,expires=excluded.expires,tries=5 WHERE email_checks.expires<=?`)
    .run(name,email,digest(code),expires,expires-60000).changes)
    throw new AppError('limit','Hãy đợi một phút trước khi gửi lại.',429);
  try {
    await send(email,'Xác minh Gmail','Mã xác minh cho '+name+' là '+code+'. Mã có hiệu lực 10 phút. Không chia sẻ mã này.');
  } catch {
    db.prepare('DELETE FROM email_checks WHERE name=? AND expires=?').run(name,expires);
    throw new AppError('send','Không gửi được mã. Vui lòng thử lại.',502);
  }
}

export function finishChange(name:string,code:unknown) {
  const db=database();
  const row=db.prepare('UPDATE email_checks SET tries=tries-1 WHERE name=? AND expires>? AND tries>0 RETURNING email,digest').get(name,Date.now());
  if (!row || typeof code!=='string' || digest(code)!==row.digest)
    throw new AppError('code','Mã chưa đúng, hết hạn hoặc đã quá 5 lần thử.');
  saveEmail(name,name,row.email);
  db.prepare('DELETE FROM email_checks WHERE name=?').run(name);
}
