'use client';
import { useCallback, useEffect, useRef, useState, type RefObject, type ReactNode } from 'react';
import type { User } from '../../src/server/admin';
import s from './admin.module.css';

type Session = { setup: boolean; needsCode?: boolean; user?: User };
type Reading = { time: number; state: string; camera: number | null; pose: number | null; queue: number | null };
type Alert = { id: number; time: number; state: string; resolved: number | null; acknowledged: string | null };
type Data = {
  alerts: Alert[];
  readings: Reading[];
  daily: { day: string; total: number; offline: number; fps: number | null }[];
  audit: { id: number; time: number; actor: string; event: string; target: string }[];
  users: (User & {email?:string})[];
  mailReady: boolean;
  canResetDatabase?: boolean;
  invites:{name:string;email:string;expires:number}[];
};
const stamp = (time: number) => new Date(time).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
const stateLabel: Record<string,string> = { offline: 'Mất kết nối với máy nhận dạng', vision_offline: 'Mất kết nối với Vision', error: 'M2 báo lỗi', running: 'Đang nhận dạng', idle: 'Đang nghỉ' };
const roleLabel = (role: string) => role === 'admin' ? 'Quản trị viên' : 'Người xem';
const reason = (e: unknown) => e instanceof Error ? e.message : 'Hãy thử lại.';

async function call<T>(query: string, body?: object): Promise<T> {
  const response = await fetch('/api/admin' + query, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : { cache: 'no-store' });
  const data = await response.json();
  if (response.status === 401 && data.error?.code === 'login') window.location.reload();
  if (!response.ok) throw new Error(data.error?.message || 'Hãy thử lại.');
  return data;
}

export function action(body: object) { return call('',body); }

function Fields({ setup, passwordOnly=false }: { setup: boolean; passwordOnly?:boolean }) {
  const password = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState('');
  function generate() {
    const field = password.current!;
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    field.value = Array.from(crypto.getRandomValues(new Uint8Array(24)), n => alphabet[n & 63]).join('');
    setNotice('Đã tạo 24 ký tự. Hãy sao chép và lưu ở nơi an toàn.');
  }
  async function copy() {
    const field = password.current!;
    const value = field.value;
    if (!value) {
      field.focus();
      return setNotice('Hãy nhập hoặc tạo mật khẩu trước.');
    }
    try {
      await navigator.clipboard.writeText(value);
      if (field.value === value) setNotice('Đã sao chép mật khẩu.');
    } catch {
      if (field.value === value) setNotice('Không sao chép được. Mở Web Admin qua HTTPS rồi thử lại.');
    }
  }
  return <>
    {!passwordOnly && <label>Tên đăng nhập<input name="name" autoComplete="username" minLength={3} maxLength={40} required /></label>}
    <label>Mật khẩu<input ref={password} onInput={() => setNotice('')} type="password" name="password" autoComplete={setup ? 'new-password' : 'current-password'} minLength={10} maxLength={128} required /></label>
    {setup && <div className={s.toolbar}>
      <button className={s.button} type="button" onClick={generate}>Tạo mật khẩu mạnh</button>
      <button className={s.button} type="button" onClick={copy}>Sao chép</button>
      <small role="status">{notice}</small>
    </div>}
    {setup && <small>Mật khẩu từ 10 ký tự.</small>}
    {setup && <label>Nhập lại mật khẩu<input name="repeat" type="password" autoComplete="new-password" required /></label>}
  </>;
}

export function Access({ children }: { children: (user: User) => ReactNode }) {
  const [mode,setMode] = useState<'login'|'forgot'|'reset'|'invite'>('login');
  const [message,setMessage] = useState('');
  const code = useRef('');
  const [session,setSession] = useState<Session>();
  const [error,setError] = useState('');
  const [pending,setPending] = useState(false);
  useEffect(() => {
    function readLink() {
      const match = /^#(reset|invite)=([a-f0-9]{64})$/.exec(location.hash);
      if (match) {
        code.current = match[2];
        history.replaceState(null,'',location.pathname);
        setMode(match[1]==='invite'?'invite':'reset');
        setMessage('');
        setError('');
      }
    }
    readLink();
    window.addEventListener('hashchange',readLink);
    return () => window.removeEventListener('hashchange',readLink);
  },[]);
  useEffect(() => {
    const check = () => call<Session>('').then(setSession).catch(e => {
      setSession(undefined);
      setError(reason(e));
    });
    void check();
    const timer = setInterval(check,30000);
    window.addEventListener('focus',check);
    return () => { clearInterval(timer); window.removeEventListener('focus',check); };
  },[]);
  if (session?.user && mode === 'login') return children(session.user);
  return <main className={s.shell + ' ' + s.access}>
    <section className={s.panel} aria-labelledby="access-title">
      <div className={s.brand}><b>P6</b>PBL6 · Web Admin</div>
      {message && <p role="status">{message}</p>}
      {mode !== 'login' ? <form key={mode} className={s.form} onSubmit={async event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        setPending(true);
        setError('');
        setMessage('');
        try {
          if (mode === 'reset' || mode === 'invite') {
            if (data.get('password') !== data.get('repeat')) throw Error('Hai mật khẩu chưa khớp.');
            const result=await call<{name?:string}>('',{action:mode==='invite'?'activate':'reset',code:code.current,password:data.get('password')});
            code.current = '';
            setSession(await call<Session>(''));
            setMessage(result.name?'Đã kích hoạt tài khoản '+result.name+'. Hãy đăng nhập.':'Đã đổi mật khẩu. Hãy đăng nhập lại.');
          } else {
            await action({action:'forgot',name:data.get('name')});
            setMessage('Nếu tài khoản có Gmail khôi phục, bạn sẽ nhận được liên kết dùng một lần trong 15 phút. Kiểm tra cả thư rác.');
          }
          setMode('login');
        } catch (e) {setError(reason(e));} finally {setPending(false);}
      }}>
        <h1 id="access-title">{mode === 'forgot' ? 'Quên mật khẩu' : mode==='invite'?'Tạo mật khẩu lần đầu':'Đặt mật khẩu mới'}</h1>
        {mode === 'forgot' ? <label>Tên đăng nhập<input name="name" autoComplete="username" required /></label> : <>
          <Fields setup passwordOnly />
        </>}
        <button className={s.primary} disabled={pending}>{mode === 'forgot' ? 'Gửi liên kết qua Gmail' : mode==='invite'?'Kích hoạt tài khoản':'Lưu mật khẩu mới'}</button>
        <button type="button" className={s.textButton} disabled={pending} onClick={()=>{setMode('login');setError('');}}>Quay lại</button>
      </form> : session && <form className={s.form} onSubmit={async event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        setPending(true);
        setError('');
        try {
          if (session.setup && data.get('password') !== data.get('repeat')) throw Error('Hai mật khẩu chưa khớp.');
          await action({ action: session.setup ? 'setup' : 'login', name: data.get('name'), password: data.get('password'), code: data.get('code') });
          setSession(await call<Session>(''));
        } catch (e) { setError(reason(e)); }
        finally { setPending(false); }
      }}>
        <h1 id="access-title">{session.setup ? 'Tạo quản trị viên đầu tiên' : 'Đăng nhập'}</h1>
        {session.setup && session.needsCode && <label>Mã khởi tạo<input name="code" autoComplete="one-time-code" required /></label>}
        <Fields setup={session.setup} />
        <button className={s.primary} disabled={pending}>{session.setup ? 'Tạo và đăng nhập' : 'Đăng nhập'}</button>
        {!session.setup && <button type="button" className={s.textButton} disabled={pending} onClick={()=>{setMode('forgot');setError('');setMessage('');}}>Quên mật khẩu?</button>}
      </form>}
      {error && <p className={s.error} role="alert">{error}</p>}
      {process.env.NEXT_PUBLIC_ADMIN_ONLY !== '1' && <a href="/">← Sign to Speech</a>}
    </section>
  </main>;
}

export function Gmail({dialog,linked,updated}:{dialog:RefObject<HTMLDialogElement|null>;linked:boolean;updated:()=>void}) {
  const [sent,setSent]=useState(0);
  const [remaining,setRemaining]=useState(0);
  useEffect(()=>{
    if (!sent) return;
    const tick=()=>setRemaining(Math.max(0,Math.ceil((sent+600000-Date.now())/1000)));
    tick();
    const timer=setInterval(tick,1000);
    return ()=>clearInterval(timer);
  },[sent]);
  const label=linked?'Đổi Gmail':'Liên kết Gmail';
  const [email,setEmail]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  return <>
    <dialog ref={dialog} className={s.dialog} aria-labelledby="gmail-title" onCancel={e=>{if(busy)e.preventDefault();}}
      onClose={()=>{setSent(0);setEmail('');setMessage('');dialog.current?.querySelector('form')?.reset();}}>
      <form className={s.form} key={email} onSubmit={async e=>{
        e.preventDefault();
        const fields=new FormData(e.currentTarget);
        setBusy(true);setMessage('');
        try {
          if (!email) {
            await action({action:'startChange',...Object.fromEntries(fields)});
            setSent(Date.now());setRemaining(600);setEmail(String(fields.get('email')));
          } else {
            await action({action:'finishChange',code:fields.get('code')});
            setSent(0);updated();setEmail('');setMessage('Đã cập nhật Gmail khôi phục.');
          }
        } catch(e){setMessage(reason(e));} finally {setBusy(false);}
      }}>
        <h2 id="gmail-title">{label} khôi phục</h2>
        {email ? <>
          <p>Mã gửi đến {email}. {remaining ? 'Còn '+Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0') : 'Mã đã hết hạn.'}</p>
          <label>Mã xác minh<input autoFocus name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{8}" required /></label>
          <button type="button" className={s.button} disabled={busy || remaining>540} onClick={async e=>{
            const form=e.currentTarget.form!;
            setBusy(true);
            try {
              await action({action:'resendChange',email});
              form.reset();setSent(Date.now());setRemaining(600);setMessage('Đã gửi mã mới. Mã cũ hết hiệu lực.');
            } catch(err){setMessage(reason(err));} finally {setBusy(false);}
          }}>{remaining>540?'Gửi lại sau '+(remaining-540)+' giây':'Gửi lại mã'}</button>
          <button type="button" disabled={busy} onClick={()=>{setSent(0);setEmail('');setMessage('');}}>Nhập lại Gmail</button>
        </> : <>
          <label>{linked?'Gmail mới':'Gmail của bạn'}<input type="email" name="email" required /></label>
          <label>Mật khẩu hiện tại<input name="password" type="password" autoComplete="current-password" required /></label>
        </>}
        {message && <p role="status">{message}</p>}
        <button className={s.primary} disabled={busy}>{email?'Xác minh':'Gửi mã'}</button>
        <button type="button" disabled={busy} className={s.button} onClick={()=>dialog.current?.close()}>Đóng</button>
      </form>
    </dialog>
  </>;
}

export function Operations({ device, tab, user, revision, openGmail }: { device: string; tab: string; user: User;revision:number;openGmail:()=>void }) {
  const invite=useRef<HTMLDialogElement>(null);
  const resetDialog = useRef<HTMLDialogElement>(null);
  const [query,setQuery]=useState('');
  const [role,setRole]=useState('');
  const [name,setName]=useState('');
  const [feedback,setFeedback]=useState('');
  const [inviteError,setInviteError]=useState('');
  const [resetError, setResetError] = useState('');
  const [data,setData] = useState<Data>();
  const [days,setDays] = useState(7);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const latest = useRef(0);
  const [loadError,setLoadError] = useState('');
  const refresh = useCallback(async () => {
    const id = ++latest.current;
    const query = new URLSearchParams({details:tab,device,days:String(days)});
    try {
      const next=await call<Data>('?'+query);
      if(id!==latest.current)return;
      setData(next);
      setLoadError('');
    } catch(e) {
      if(id===latest.current)setLoadError(reason(e));
    }
  },[device,days,tab]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh,10000);
    return () => { ++latest.current; clearInterval(timer); };
  },[refresh,revision]);
  async function submit(body: object, form?: HTMLFormElement) {
    setBusy(true);
    setError('');
    setFeedback(''); setInviteError('');
    try {
      await action(body);
      if(form){form.reset();invite.current?.close();setFeedback('Đã gửi lời mời.');}
      await refresh();
    }
    catch (e) { if(form && invite.current?.open)setInviteError(reason(e));else setError(reason(e)); }
    finally { setBusy(false); }
  }
  const normalized=name.trim().toLowerCase();
  const self=normalized===user.name;
  const conflict=self ? 'Đây là tài khoản của bạn. Bạn có thể quản lý Gmail ngay tại đây.'
    : data?.users.some(u=>u.name===normalized) ? 'Tên đăng nhập đã được sử dụng.'
    : data?.invites.some(u=>u.name===normalized) ? 'Đã có lời mời. Hãy gửi lại hoặc thu hồi lời mời cũ.' : '';
  const people=data?.users.filter(u=>(!role || u.role===role) && (u.name+' '+(u.email||'')).toLowerCase().includes(query.trim().toLowerCase()));
  const open=data?.alerts.filter(item=>!item.resolved) ?? [];
  const closed=data?.alerts.filter(item=>item.resolved) ?? [];
  const last=data?.readings[0];
  return <>
    {error && <p role="alert" className={s.error}>{error}</p>}
    {loadError && <p role="alert" className={s.error}>Chưa cập nhật được dữ liệu. {loadError} <button className={s.button} onClick={refresh}>Thử lại</button></p>}
    {!data && !loadError && <p role="status">Đang tải…</p>}
    {data && tab === 'events' && <>
      <div className={s.sectionHead}>
        <div className={s.muted}>{last ? 'Lần ghi cuối · '+stamp(last.time) : 'Chưa có bản ghi trong khoảng đã chọn'}</div>
        <label>Khoảng thời gian <select value={days} onChange={e=>{setData(undefined);setDays(Number(e.target.value));}}>
          {[1,7,30].map(n=><option key={n} value={n}>{n===1?'Hôm nay':n+' ngày'}</option>)}
        </select></label>
      </div>
      <section className={s.panel}>
        <h2>Cảnh báo đang mở · {open.length}</h2>
        {!open.length && <p className={s.muted}>{last?'Không có cảnh báo đang mở.':'Chưa đủ dữ liệu để xác định trạng thái.'}</p>}
        {open.map(item=><div className={s.incident} key={item.id}>
          <div><strong>{stateLabel[item.state]}</strong><p className={s.muted}>Từ {stamp(item.time)}</p></div>
          {item.acknowledged ? <span>Đã xem · {item.acknowledged}</span> :
            user.role==='admin' && <button className={s.button} disabled={busy} onClick={()=>void submit({action:'ack',id:item.id})}>Đánh dấu đã xem</button>}
          <p>{item.state === 'offline' ? 'Kiểm tra nguồn của Pi, mạng và dịch vụ nhận dạng.'
            : item.state === 'vision_offline' ? 'Kiểm tra máy tính chạy Vision và kết nối mạng với Pi.'
            : 'Kiểm tra lỗi trên máy nhận dạng.'} Cảnh báo tự đóng khi trạng thái thay đổi.</p>
        </div>)}
        {!!closed.length && <details><summary>Cảnh báo đã đóng · {closed.length}</summary>
          {closed.map(item=><p key={item.id}>{stateLabel[item.state]} · {stamp(item.time)} → {stamp(item.resolved!)}</p>)}
        </details>}
      </section>
      <section className={s.panel}>
        <div className={s.sectionHead}><h2>Lịch sử thiết bị</h2><span className={s.muted}>{device}</span></div>
        <p className={s.muted}>Homelab ghi mỗi 30 giây và khi trạng thái thay đổi. Nhiều lần đo mất kết nối có thể thuộc cùng một sự cố.</p>
        {data.daily.length>0 && <table className={s.daily}>
          <thead><tr><th>Ngày</th><th>Lần đo</th><th>Mất kết nối</th><th>FPS camera</th></tr></thead>
          <tbody>{data.daily.map(row=><tr key={row.day}>
            <td>{row.day.split('-').reverse().join('/')}</td><td>{row.total}</td>
            <td><span className={row.offline?s.loss:undefined}>{row.offline}</span><meter aria-label="Tỷ lệ mẫu mất kết nối" max={row.total} value={row.offline}/></td>
            <td>{row.fps ?? '—'}</td>
          </tr>)}</tbody>
        </table>}
        {last && <><small className={s.muted}>FPS là số khung hình trung bình mỗi giây khi camera hoạt động. Dấu — nghĩa là chưa có số đo.</small>
          <details><summary>{data.readings.length} bản ghi gần nhất</summary>
            <div className={s.readings}>{data.readings.map(row=><div key={row.time}>
              <time>{stamp(row.time)}</time><strong>{stateLabel[row.state]}</strong>
              {row.camera!==null && <span>Camera {row.camera} FPS</span>}
              {row.pose!==null && <span>Tư thế {row.pose} FPS</span>}
              {row.queue!==null && <span>Chờ {row.queue}</span>}
            </div>)}</div>
          </details></>}
      </section>
    </>}
    {data && tab === 'accounts' && user.role === 'admin' && <>
      <section className={s.panel}>
        <div className={s.sectionHead}>
          <h2>Thành viên · {data.users.length}</h2>
          <button className={s.primary} disabled={busy} onClick={()=>{setName('');setInviteError('');invite.current?.showModal();}}>+ Mời thành viên</button>
        </div>
        {feedback && <p className={s.notice} role="status">{feedback}</p>}
        <div className={s.filters}>
          <input type="search" aria-label="Tìm thành viên" placeholder="Tìm tên hoặc Gmail" value={query} onChange={e=>setQuery(e.target.value)} />
          <select aria-label="Lọc quyền" value={role} onChange={e=>setRole(e.target.value)}>
            <option value="">Tất cả quyền</option><option value="admin">Quản trị viên</option><option value="viewer">Người xem</option>
          </select>
        </div>
        <dialog className={s.dialog} ref={invite} aria-labelledby="invite-title" onCancel={e=>{if(busy)e.preventDefault();}} onClose={()=>invite.current?.querySelector('form')?.reset()}>
          <form className={s.form} onSubmit={event=>{
            event.preventDefault();
            if(conflict||busy||!data.mailReady)return;
            const form=event.currentTarget;
            void submit({action:'invite',...Object.fromEntries(new FormData(form))},form);
          }}>
            <h2 id="invite-title">Mời thành viên</h2>
            {!data.mailReady && <p className={s.error}>Chưa bật gửi thư. Chủ homelab cần chạy configure-gmail.sh và kiểm tra tên miền Funnel.</p>}
            <label>Tên đăng nhập<input autoFocus name="name" autoComplete="off" value={name} onChange={e=>{setName(e.target.value);setInviteError('');}} minLength={3} maxLength={40} required /></label>
            {conflict && <p role="alert" className={s.error}>{conflict}</p>}
            {self && <button type="button" className={s.button} onClick={()=>{invite.current?.close();openGmail();}}>{user.hasEmail?'Đổi Gmail':'Liên kết Gmail'}</button>}
            <label>Gmail thành viên<input name="email" type="email" autoComplete="off" required /></label>
            <small>Thành viên có 24 giờ để tự đặt mật khẩu và nhận quyền Người xem.</small>
            {inviteError && <p role="alert" className={s.error}>{inviteError}</p>}
            <div className={s.toolbar}>
              <button type="button" className={s.button} disabled={busy} onClick={()=>invite.current?.close()}>Hủy</button>
              <button className={s.primary} disabled={busy || !!conflict || !data.mailReady}>{busy?'Đang gửi…':'Gửi lời mời'}</button>
            </div>
          </form>
        </dialog>
        <div className={s.tableScroll}><table className={s.members}>
          <thead><tr><th>Tài khoản</th><th>Gmail khôi phục</th><th>Quyền</th><th>Thao tác</th></tr></thead>
          <tbody>{people?.map(person=><tr key={person.name}>
            <td><strong>{person.name}</strong>{person.name===user.name && ' · Bạn'}</td>
            <td>{person.email || 'Chưa liên kết'}</td>
            <td>{roleLabel(person.role)}</td>
            <td>{person.name===user.name ? <button className={s.textButton} onClick={openGmail}>{person.email?'Đổi Gmail':'Liên kết Gmail'}</button> :
              <button className={s.button} disabled={busy} onClick={()=>{
                const role=person.role==='admin'?'viewer':'admin';
                if(confirm('Đổi quyền của '+person.name+' thành '+roleLabel(role)+'?'))void submit({action:'role',name:person.name,role});
              }}>Đổi quyền</button>}</td>
          </tr>)}</tbody>
        </table></div>
        {!people?.length && <p>Không tìm thấy thành viên phù hợp.</p>}
        {!!data.invites.length && <h2>Lời mời · {data.invites.length}</h2>}
        {data.invites.map(item=><div key={item.name} className={s.toolbar}>
          <span>{item.name} · {item.email} · {item.expires>Date.now()?'Chờ kích hoạt đến '+stamp(item.expires):'Đã hết hạn'}</span>
          <button className={s.button} disabled={busy} onClick={()=>void submit({action:'invite',name:item.name,email:item.email})}>Gửi lại</button>
          <button className={s.button} disabled={busy} onClick={()=>void submit({action:'cancelInvite',name:item.name})}>Thu hồi</button>
        </div>)}
      </section>
      {data.canResetDatabase && <section className={s.panel}>
        <h2>Đặt lại Web Admin</h2>
        <button type="button" className={s.danger} disabled={busy} onClick={() => {
          setResetError('');
          resetDialog.current?.showModal();
        }}>Reset Web Admin</button>
        <dialog ref={resetDialog} className={s.dialog} aria-labelledby="reset-database-title"
          onCancel={event => { if (busy) event.preventDefault(); }}
          onClose={() => resetDialog.current?.querySelector('form')?.reset()}>
          <form className={s.form} onSubmit={async event => {
            event.preventDefault();
            if (busy) return;
            const fields = new FormData(event.currentTarget);
            setBusy(true);
            setResetError('');
            try {
              await action({ action: 'resetDatabase', password: fields.get('password'), code: fields.get('code'), confirmation: fields.get('confirmation') });
              window.location.replace('/admin');
            } catch (error) {
              setResetError(reason(error));
            } finally {
              setBusy(false);
            }
          }}>
            <h2 id="reset-database-title">Xóa dữ liệu Web Admin</h2>
            <p>Tất cả tài khoản, hội thoại, lịch sử thiết bị, cảnh báo và nhật ký quản trị sẽ bị xóa. Sau đó bạn dùng mã khởi tạo để tạo lại quản trị viên.</p>
            <label>Mật khẩu admin hiện tại<input name="password" type="password" autoComplete="current-password" required /></label>
            <label>Mã khởi tạo<input name="code" type="password" autoComplete="off" required /></label>
            <label>Nhập RESET để xác nhận<input name="confirmation" pattern="RESET" autoComplete="off" required /></label>
            {resetError && <p role="alert" className={s.error}>{resetError}</p>}
            <div className={s.toolbar}>
              <button type="button" className={s.button} disabled={busy} onClick={() => resetDialog.current?.close()}>Hủy</button>
              <button className={s.danger} disabled={busy}>{busy ? 'Đang xóa…' : 'Xóa và thiết lập lại'}</button>
            </div>
          </form>
        </dialog>
      </section>}
    </>}
    {data && tab==='audit' && user.role==='admin' && <>
      <section className={s.panel}><h2>Nhật ký · 100 thao tác gần nhất</h2>
        <div className={s.tableScroll}><table><thead><tr><th>Thời gian</th><th>Tài khoản</th><th>Thao tác</th><th>Đối tượng</th></tr></thead>
          <tbody>{data.audit.map(row => <tr key={row.id}><td>{stamp(row.time)}</td><td>{row.actor}</td><td>{row.event}</td><td>{row.target}</td></tr>)}</tbody>
        </table></div>
      </section>
    </>}
  </>;
}
