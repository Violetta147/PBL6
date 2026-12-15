'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Conversation, Message, MessageSource } from '../../src/contracts';
import { formatUserFacingState, type SlrSnapshot } from '../../src/lib/slrClient';
import s from './admin.module.css';
import { Access, action, Operations, Gmail } from './Access';
import type { User } from '../../src/server/admin';

type Overview = {
  device: string;
  conversations: number;
  messages: number;
  sources: Record<MessageSource, number>;
  days: { date: string; messages: number; sign: number }[];
};
type Detail = { conversation: Conversation; messages: Message[] };
type Device = SlrSnapshot & { pose_fps?: number; turnCount?: number; vision_status?: 'online' | 'offline' | 'unknown' };
type Sample = { time: number; camera: number; pose: number | undefined };
type Tab = 'overview' | 'history' | 'device' | 'events' | 'accounts' | 'audit';

const sources = { sign: 'Ký hiệu', voice: 'Giọng nói', keyboard: 'Bàn phím', external: 'Nguồn ngoài' };
const tabs: Record<Tab, string> = { overview: 'Tổng quan', history: 'Hội thoại', device: 'Thiết bị', events: 'Lịch sử & cảnh báo', accounts: 'Tài khoản', audit: 'Nhật ký' };
const timestamp = (value: string | number) => new Date(value).toLocaleString('vi-VN', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh',
});
const count = (value?: number) => value?.toLocaleString('vi-VN') ?? '—';
const pageSize = 12;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', ...init });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? 'Không tải được dữ liệu.');
  return body as T;
}
const json = (method: string, body: object): RequestInit => ({
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const messageOf = (error: unknown) => error instanceof Error ? error.message : 'Hãy thử lại.';

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return <article className={s.metric}><span>{label}</span><strong>{value}</strong><small>{note}</small></article>;
}

export default function Admin() {
  return <Access>{user => <Dashboard key={user.name + user.role} user={user} />}</Access>;
}

const icons: Record<Tab,string> = {
  overview:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  history:'M4 4h16v13H9l-5 4z M8 9h8 M8 13h5',
  device:'M3 4h18v13H3z M12 17v4 M8 21h8 M6 11h3l2-4 3 7 2-3h2',
  events:'M3 10a9 9 0 1 1 1 7 M3 4v6h6 M12 7v5l3 2',
  accounts:'M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M3 20a7 6 0 0 1 14 0 M17 5a4 4 0 0 1 0 7 M19 15q3 1 3 5',
  audit:'M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h4',
};
const sections = (Object.keys(tabs) as Tab[]).filter(key=>!['history','accounts','audit'].includes(key));

function Dashboard({ user }: { user: User }) {
  const manager = user.role === 'admin';
  const [tab, setTab] = useState<Tab>('overview');
  const [revision, setRevision] = useState(0);
  const available = manager ? Object.keys(tabs) as Tab[] : sections;
  const dialog = useRef<HTMLDialogElement>(null);
  const personal = useRef<HTMLDivElement>(null);
  const [profile,setProfile] = useState(false);
  useEffect(()=>{
    if(!profile)return;
    function outside(e:PointerEvent) {
      if (!personal.current?.contains(e.target as Node)) setProfile(false);
    }
    function escape(e:KeyboardEvent) {
      if(e.key==='Escape') {
        setProfile(false);
        personal.current?.querySelector('button')?.focus();
      }
    }
    document.addEventListener('pointerdown',outside);
    document.addEventListener('keydown',escape);
    return ()=>{
      document.removeEventListener('pointerdown',outside);
      document.removeEventListener('keydown',escape);
    };
  },[profile]);
  const [linked,setLinked] = useState(user.hasEmail);
  useEffect(()=>setLinked(user.hasEmail),[user.hasEmail]);
  useEffect(()=>{
    function readTab() {
      const target=location.hash.slice(1) as Tab;
      if(target.includes('=')) return;
      setTab(Object.hasOwn(tabs,target) && (manager || sections.includes(target)) ? target : 'overview');
      setNotice('');
      setProfile(false);
    }
    readTab();
    window.addEventListener('hashchange',readTab);
    return ()=>window.removeEventListener('hashchange',readTab);
  },[manager]);

  const [overview, setOverview] = useState<Overview>();
  const [records, setRecords] = useState<Conversation[]>([]);
  const [query, setQuery] = useState('');
  const [period, setPeriod] = useState(7);
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<Detail>();
  const [title, setTitle] = useState('');
  const [draft, setDraft] = useState('');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [base, setBase] = useState('');
  const [monitoring, setMonitoring] = useState(true);
  const [device, setDevice] = useState<Device>();
  const [connection, setConnection] = useState<'checking' | 'online' | 'offline'>('checking');
  const [lastSeen, setLastSeen] = useState<number>();
  const [samples, setSamples] = useState<Sample[]>([]);
  const ready = Boolean(overview);

  const refresh = useCallback(async () => {
    const summary = await api<Overview>('/api/admin/overview');
    const conversations = manager ? await api<Conversation[]>('/api/conversations') : [];
    setBase(summary.device);
    setOverview(summary);
    setRecords(conversations);
  }, [manager]);

  useEffect(() => {
    void refresh().catch(e => setError(messageOf(e))).finally(() => setLoading(false));
  }, [refresh]);

  useEffect(() => {
    if (!base || !monitoring || !ready) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let request: AbortController | undefined;
    async function readDevice() {
      request = new AbortController();
      try {
        const endpoint = process.env.NEXT_PUBLIC_ADMIN_ONLY === '1' ? '/api/admin/overview?live' : base + '/api/state';
        const response = await fetch(endpoint, {
          cache: 'no-store', signal: AbortSignal.any([request.signal, AbortSignal.timeout(3500)]),
        });
        if (!response.ok) throw new Error();
        const state: Device = await response.json();
        if (typeof state.running !== 'boolean' || !Number.isFinite(state.capture_fps)) throw new Error();
        if (!active) return;
        const time = Date.now();
        setDevice(state);
        setConnection('online');
        setLastSeen(time);
        if (state.running || state.draining) setSamples(previous => [...previous.slice(-19), {
          time, camera: state.capture_fps, pose: Number.isFinite(state.pose_fps) ? state.pose_fps : undefined,
        }]);
      } catch {
        if (active) {
          setDevice(undefined);
          setConnection('offline');
        }
      } finally {
        if (active) timer = setTimeout(readDevice, 3000);
      }
    }
    void readDevice();
    return () => { active = false; request?.abort(); clearTimeout(timer); };
  }, [base, monitoring, ready, revision]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try { await action(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  }

  async function open(id: string) {
    const next = await api<Detail>('/api/conversations/' + encodeURIComponent(id));
    setDetail(next);
    setTitle(next.conversation.title);
    setCreating(false);
  }

  function canLeaveEditor() {
    const changed = (creating && draft.trim()) || (detail && title !== detail.conversation.title);
    return !changed || window.confirm('Bỏ nội dung chưa lưu?');
  }

  const lookup = query.trim().toLocaleLowerCase('vi-VN');
  const filtered = records.filter(record => record.title.toLocaleLowerCase('vi-VN').includes(lookup));
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const days = overview?.days.slice(-period) ?? [];
  const peak = Math.max(1, ...days.map(day => day.messages));
  const peakFps = Math.max(1, ...samples.map(sample => Math.max(sample.camera, sample.pose ?? 0)));
  const health = monitoring ? (connection === 'online' ? 'Đã kết nối' : connection === 'offline' ? 'Mất kết nối' : 'Đang kiểm tra') : 'Đã tạm dừng';
  const liveDevice = monitoring ? device : undefined;

  function exportCsv() {
    const quote = (value: string) => '"' + (/^\s*[=+\-@\t\r]/u.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';
    const lines = filtered.map(row => [row.title, timestamp(row.createdAt), timestamp(row.updatedAt), String(row.messageCount)].map(quote).join(','));
    const blob = new Blob(['\uFEFF' + ['Tên hội thoại,Ngày tạo,Cập nhật,Số tin nhắn', ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'pbl6-hoi-thoai.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const vision = monitoring && connection === 'online' ? device?.vision_status : undefined;
  const incident = !monitoring ? undefined
    : connection === 'offline' ? {
        title: 'Mất kết nối với máy nhận dạng',
        next: 'Kiểm tra Pi có bật, dịch vụ M2 đang chạy và mạng từ máy chủ quản trị đến Pi.',
      } : vision === 'offline' ? {
        title: 'Mất kết nối với Vision',
        next: 'Kiểm tra máy tính chạy Vision và kết nối mạng giữa máy đó với Pi.',
      } : device?.last_error ? {
        title: 'Máy nhận dạng báo lỗi',
        next: 'Mở mục Thiết bị để xem lỗi gần nhất của máy nhận dạng.',
      } : undefined;
  const warning = Boolean(incident);
  function openGmail() {
    setProfile(false);
    dialog.current?.showModal();
  }
  return <div className={s.shell}>
    <aside className={s.sidebar}>
      <div className={s.brand}><b>P6</b><div>PBL6 <small>Web Admin</small></div></div>
      <nav aria-label="Quản trị">
        {available.map(key=><button key={key} aria-current={tab === key ? 'page' : undefined}
          onClick={()=>{location.hash=key;setProfile(false);}}>
          <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round"><path d={icons[key]}/></svg>
          {tabs[key]}
        </button>)}
      </nav>
      <select className={s.mobileNav} aria-label="Chuyển trang" value={tab} onChange={e=>location.hash=e.target.value}>
        {available.map(key=><option key={key} value={key}>{tabs[key]}</option>)}
      </select>
      <div className={s.profile} ref={personal}>
        <button className={s.avatar} aria-label="Menu cá nhân" aria-expanded={profile} onClick={()=>setProfile(!profile)}>
          <b>{user.name[0].toUpperCase()}</b><span>{user.name}<small>{manager?'Quản trị viên':'Người xem'}</small></span>⌄
        </button>
        {profile && <div className={s.pop}>
          <button className={s.button} onClick={openGmail}>{linked?'Đổi Gmail':'Liên kết Gmail'}</button>
          <button className={s.button} onClick={() => void run(async () => {
            await action({action:'logout'});
            window.location.replace(location.pathname);
          })}>Đăng xuất</button>
          {process.env.NEXT_PUBLIC_ADMIN_ONLY !== '1' && <Link href="/">Mở Sign to Speech</Link>}
        </div>}
      </div>
    </aside>
    <Gmail dialog={dialog} linked={!!linked} updated={()=>{setLinked(true);setRevision(n=>n+1);}} />
    <main className={s.main}>
      <header className={s.header}>
        <div><h1>{tabs[tab]}</h1><p>{{
          overview: 'Trạng thái hệ thống và dữ liệu đã lưu.',
          history: 'Xem, chỉnh sửa và xuất danh sách hội thoại.',
          device: 'Chỉ số đọc trực tiếp từ dịch vụ nhận dạng ký hiệu.',
          events: 'Theo dõi các lần mất kết nối và lỗi nhận dạng.',
          accounts: 'Quản lý thành viên và quyền truy cập.', audit: '100 thao tác quản trị gần nhất.',
        }[tab]}</p></div>
        <div className={s.toolbar}>
        <button className={s.bell} data-warning={!!warning} aria-label={warning?'Cảnh báo thiết bị đang mở':'Xem cảnh báo thiết bị'} title={warning?'Thiết bị có cảnh báo':'Xem lịch sử và cảnh báo'} onClick={()=>location.hash='events'}>
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M5 10a7 7 0 0 1 14 0v4l2 4H3l2-4zM10 21h4"/></svg>
        </button>
        <button className={s.button} aria-label="Làm mới" disabled={busy || loading} onClick={() => void run(async () => {
          await refresh();
          setRevision(n=>n+1);
          setNotice('Đã cập nhật dữ liệu đã lưu.');
        })}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 9a8.5 8.5 0 1 0 0 6 M20 3v6h-6"/></svg><span>Làm mới</span></button></div>
      </header>
      {loading && <p role="status">Đang tải dữ liệu…</p>}
      {error && <p className={s.error} role="alert">{error}</p>}
      {notice && <p className={s.notice} role="status">{notice}</p>}
      {incident && tab === 'device' && <div role="alert" className={s.error}>
        {incident.title}
        <button className={s.button} onClick={() => location.hash='events'}>Xem cảnh báo</button>
      </div>}
      {tab === 'overview' && <div className={s.opsGrid}>
        <section className={s.panel} aria-labelledby="device-summary">
          <h2 id="device-summary">Trạng thái thiết bị</h2>
          <dl className={s.healthList}>
            <div>
              <dt>Raspberry Pi <small>Dịch vụ M2</small></dt>
              <dd data-state={monitoring ? connection : 'unknown'}><span>{health}</span>
                {lastSeen && <small>Phản hồi gần nhất · {timestamp(lastSeen)}</small>}
              </dd>
            </div>
            <div>
              <dt>Vision <small>Xử lý hình ảnh</small></dt>
              <dd data-state={vision ?? 'unknown'}>{vision === 'online' ? 'Đã kết nối'
                : vision === 'offline' ? 'Mất kết nối' : 'Chưa xác định'}</dd>
            </div>
          </dl>
        </section>
        <section className={s.panel} data-incident={Boolean(incident)} aria-labelledby="incident-summary">
          <h2 id="incident-summary">Việc cần xử lý</h2>
          {incident ? <>
            <div role="alert" className={s.incidentSummary}><strong>{incident.title}</strong><p>{incident.next}</p></div>
            <div className={s.toolbar}>
              {connection === 'online' && <a href="#device" className={s.button}>Xem thiết bị</a>}
              <a href="#events" className={s.textButton}>Xem diễn biến</a>
            </div>
          </> : <p className={s.muted}>{!monitoring ? 'Đã tạm dừng theo dõi trực tiếp.'
            : connection === 'checking' ? 'Đang kiểm tra kết nối.'
            : vision === 'online' ? 'Chưa phát hiện cảnh báo.'
            : 'Chưa có dữ liệu về kết nối Vision.'}</p>}
        </section>
      </div>}
      {(tab === 'events' || tab === 'accounts' || tab === 'audit') && <Operations key={tab} revision={revision} openGmail={openGmail} device={base} tab={tab} user={user} />}
      {overview && tab === 'overview' && <>
        <section aria-labelledby="stats-summary">
          <h2 className={s.statsHeading} id="stats-summary">Thống kê tin nhắn và hội thoại</h2>
          <div className={s.summaryMetrics}>
            <Metric label="Hội thoại" value={count(overview.conversations)} note="Đã lưu trên máy" />
            <Metric label="Tin nhắn" value={count(overview.messages)} note="Mọi nguồn nhập" />
            <Metric label="Tin từ ký hiệu" value={count(overview.sources.sign)} note="Đã lưu vào lịch sử" />
          </div>
        </section>
        <div className={s.overviewGrid}>
          <section className={s.panel}>
            <div className={s.sectionHead}><h2>Tin nhắn theo ngày</h2>
              <select aria-label="Khoảng ngày" value={period} onChange={event => setPeriod(Number(event.target.value))}>
                <option value={7}>7 ngày</option><option value={30}>30 ngày</option>
              </select></div>
            <div className={s.legend}><span><i /> Tin nhắn từ ký hiệu</span><span><i /> Nguồn khác</span></div>
            <div className={[s.chart, s.messageChart].join(' ')} role="img" aria-label="Biểu đồ tin nhắn đã lưu theo ngày">
              {days.map((day, index) => <div className={s.column} key={day.date}>
                <div className={s.barArea} title={day.date + ' · ' + day.messages + ' tin, ' + day.sign + ' từ ký hiệu'}>
                  <div className={s.total} style={{ height: (day.messages / peak * 100) + '%' }}>
                    <div className={s.sign} style={{ height: (day.messages ? day.sign / day.messages * 100 : 0) + '%' }} />
                  </div>
                </div>
                <small className={period === 30 && index % 10 !== 0 ? s.denseLabel : undefined}>
                  {period === 7 || index % 5 === 0 ? day.date.slice(8) + '/' + day.date.slice(5, 7) : '　'}
                </small>
              </div>)}
            </div>
            <p className={s.muted}>{count(days.reduce((sum, day) => sum + day.messages, 0))} tin nhắn trong {period} ngày · Giờ Việt Nam</p>
            <details><summary>Xem số liệu theo ngày</summary><ul className={s.dayList}>
              {days.map(day => <li key={day.date}>{day.date} · {day.messages} tin · {day.sign} từ ký hiệu</li>)}
            </ul></details>
          </section>
          <section className={s.panel}><h2>Nguồn nhập</h2>
            {Object.entries(sources).map(([key, label]) => {
              const value = overview.sources[key as MessageSource] ?? 0;
              return <div key={key} className={s.source}>
                <div><span>{label}</span><b>{count(value)}</b></div>
                <progress aria-label={label} value={value} max={Math.max(1, overview.messages)} />
              </div>;
            })}
            <p className={s.muted}>Một tin nhắn có thể có nhiều nguồn.</p>
          </section>
        </div>
      </>}
      {manager && overview && tab === 'history' && <section className={s.panel}>
        <div className={s.toolbar}>
          <input aria-label="Tìm tên hội thoại" placeholder="Tìm tên hội thoại…" value={query} onChange={event => {
            setQuery(event.target.value); setPage(1);
          }} />
          <button className={s.button} disabled={!filtered.length} onClick={exportCsv}>Xuất CSV</button>
          <button className={s.primary} disabled={busy || creating} onClick={() => {
            if (!canLeaveEditor()) return;
            setDetail(undefined);
            setCreating(true);
          }}>+ Tạo hội thoại</button>
        </div>
        {creating && <form className={s.form} onSubmit={event => {
          event.preventDefault();
          void run(async () => {
            const result = await api<{ conversation: Conversation }>('/api/conversations', json('POST', { text: draft.trim(), sources: ['keyboard'] }));
            setCreating(false);
            setDraft('');
            await refresh();
            await open(result.conversation.id);
            setNotice('Đã tạo hội thoại.');
          });
        }}><label>Tin nhắn đầu tiên<textarea required maxLength={4000} value={draft} onChange={event => setDraft(event.target.value)} /></label>
          <button className={s.primary} disabled={busy || !draft.trim()}>Tạo</button>
          <button type="button" className={s.button} disabled={busy} onClick={() => {
            if (!canLeaveEditor()) return;
            setDraft('');
            setCreating(false);
          }}>Hủy</button>
        </form>}
        {detail && <section className={s.form} aria-label="Chi tiết hội thoại">
          <form className={s.toolbar} onSubmit={event => {
            event.preventDefault();
            void run(async () => {
              await api('/api/conversations/' + encodeURIComponent(detail.conversation.id), json('PATCH', { title: title.trim() }));
              await open(detail.conversation.id);
              await refresh();
              setNotice('Đã đổi tên hội thoại.');
            });
          }}>
            <input aria-label="Tên hội thoại" required maxLength={80} value={title} onChange={event => setTitle(event.target.value)} />
            <button className={s.primary} disabled={busy || !title.trim()}>Lưu tên</button>
            <button className={s.button} type="button" disabled={busy} onClick={() => {
              if (canLeaveEditor()) setDetail(undefined);
            }}>Đóng</button>
          </form>
          <ol className={s.messages}>{detail.messages.map(message => <li key={message.id}>
            <p>{message.text}</p><small>{timestamp(message.createdAt)} · {message.sources.map(source => sources[source]).join(', ')}</small>
          </li>)}</ol>
          <button className={s.danger} disabled={busy} onClick={() => {
            if (!window.confirm('Xóa hội thoại này và toàn bộ tin nhắn bên trong?')) return;
            void run(async () => {
              await api('/api/conversations/' + encodeURIComponent(detail.conversation.id), { method: 'DELETE' });
              setDetail(undefined);
              await refresh();
              setNotice('Đã xóa hội thoại.');
            });
          }}>Xóa hội thoại</button>
        </section>}
        <div className={s.tableScroll}><table><thead><tr><th scope="col">Hội thoại</th><th scope="col">Cập nhật</th><th scope="col">Tin nhắn</th></tr></thead>
          <tbody>{visible.map(row => <tr key={row.id}>
            <td><button className={s.textButton} disabled={busy} onClick={() => {
              if (!canLeaveEditor()) return;
              setDraft('');
              void run(() => open(row.id));
            }}>{row.title}</button></td>
            <td>{timestamp(row.updatedAt)}</td><td>{row.messageCount}</td>
          </tr>)}</tbody></table></div>
        {!visible.length && <p className={s.muted}>{lookup ? 'Không tìm thấy hội thoại phù hợp.' : 'Chưa có hội thoại đã lưu.'}</p>}
        <div className={s.pagination}>
          <span>{filtered.length} hội thoại · Trang {currentPage}/{pageCount}</span>
          <button className={s.button} disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Trước</button>
          <button className={s.button} disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>Sau</button>
        </div>
      </section>}
      {overview && tab === 'device' && <>
        <section className={s.panel}>
          <div className={s.sectionHead}><div><h2>Máy nhận dạng M2</h2><p className={s.muted}>{base}</p></div>
            <button className={s.button} onClick={() => {
              if (!monitoring) setConnection('checking');
              setMonitoring(!monitoring);
            }}>{monitoring ? 'Tạm dừng hiển thị' : 'Tiếp tục hiển thị'}</button>
          </div>
          <p className={s.status} data-online={monitoring && connection === 'online'}>{health}</p>
          <p className={s.muted}>Máy chủ vẫn ghi lịch sử khi bạn tạm dừng hiển thị hoặc đóng trang.</p>
          {liveDevice && <p>{formatUserFacingState(liveDevice.running, liveDevice.draining, liveDevice.segmenter_state)}</p>}
          {liveDevice?.last_error && <p role="alert" className={s.error}>{liveDevice.last_error}</p>}
          {lastSeen && <p className={s.muted}>Phản hồi gần nhất · {timestamp(lastSeen)}</p>}
          <div className={s.metrics}>
            <Metric label="Camera FPS" value={count(liveDevice?.capture_fps)} note="Khung hình thu mỗi giây" />
            <Metric label="FPS xử lý tư thế" value={count(liveDevice?.pose_fps)} note="Khung hình xử lý mỗi giây" />
            <Metric label="Đoạn chờ" value={count(liveDevice?.queue_depth)} note="Chờ xử lý" />
            <Metric label="Lượt ký đã chốt" value={count(liveDevice?.turnCount ?? liveDevice?.utterances?.length)} note="Trong phiên hiện tại" />
          </div>
        </section>
        <section className={s.panel}><h2>Tốc độ trong lúc nhận dạng</h2>
          {samples.length ? <>
            <div className={s.legend}><span><i /> Camera</span><span><i /> Xử lý tư thế</span></div>
            <div className={s.chart} role="img" aria-label="Biểu đồ FPS theo lần đo">
              {samples.map(sample => <div className={s.barArea + ' ' + s.pair} key={sample.time}
                title={timestamp(sample.time) + ' · Camera ' + sample.camera + ' FPS · Xử lý ' + count(sample.pose) + ' FPS'}>
                <div className={s.sign} style={{ height: sample.camera / peakFps * 100 + '%' }} />
                <div className={s.total} style={{ height: (sample.pose ?? 0) / peakFps * 100 + '%' }} />
              </div>)}
            </div>
            <p className={s.muted}>{samples.length} mẫu gần nhất trong lần mở trang này · Cao nhất {count(peakFps)} FPS</p>
            <details><summary>Xem số liệu từng lần đo</summary>
              <ul className={s.dayList}>{samples.map(sample => <li key={sample.time}>
                {new Date(sample.time).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })} · Camera {count(sample.camera)} FPS · Xử lý {count(sample.pose)} FPS
              </li>)}</ul>
            </details>
          </> : <p className={s.muted}>Chưa có mẫu FPS. Mở Sign to Speech và bắt đầu ký để ghi nhận tốc độ.</p>}
        </section>
      </>}
    </main>
  </div>;
}
