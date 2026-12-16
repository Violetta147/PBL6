'use client';

import { useEffect, useState } from 'react';
import type { Message } from '../../src/contracts';
import { LiveGlossPicker } from '../../src/components/LiveSigningCard';
import { PhoneRecorder } from '../../src/components/PhoneRecorder';
import { companionRequest, useCompanion, type Control } from '../../src/lib/companion';
import { MessageCard, MessageText } from '../../src/components/MessageCard';
import { formatUserFacingState } from '../../src/lib/slrClient';

export default function CompanionPage() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [pin, setPin] = useState('');
  const [publicPage, setPublicPage] = useState(false);
  const [secure, setSecure] = useState<boolean>();
  const [limit, setLimit] = useState(120);
  const [history, setHistory] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const phone = useCompanion(data => {
    setMessages(data.messages ?? []);
    if (data.maxRecordSeconds) setLimit(data.maxRecordSeconds);
  });

  useEffect(() => {
    setSecure(window.isSecureContext && !!navigator.mediaDevices?.getUserMedia);
    setPublicPage(location.hostname === 'join.vohoangminh.site');
    function redeem() {
      const secret = new URLSearchParams(location.hash.slice(1)).get('join');
      if (!secret) return;
      window.history.replaceState(null, '', '/companion');
      setError('');
      if (/^[\w-]{43}$/.test(secret)) void phone.connect({ secret });
      else setError('Liên kết không hợp lệ. Hãy quét mã QR mới.');
    }
    redeem();
    window.addEventListener('hashchange', redeem);
    return () => window.removeEventListener('hashchange', redeem);
  }, []);

  useEffect(() => {
    if (!phone.token) { setMessages([]); setHistory(false); }
  }, [phone.token]);

  async function control(command: Control) {
    if (busy || !phone.paired) return;
    setBusy(true);
    setError('');
    try { await companionRequest('control', phone.token, command); }
    catch { setError('Chưa gửi được thao tác. Hãy kiểm tra thiết bị chính.'); }
    finally { setBusy(false); }
  }

  const latest = messages.at(-1);
  const live = phone.live;
  return <main className="mx-auto flex h-dvh max-w-2xl flex-col bg-slate-50 text-slate-900">
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-slate-900 px-4 py-3 text-white">
      <h1 className="text-xl font-semibold">Đồng hành</h1>
      {phone.paired && <div className="flex gap-2">
        <button className="min-h-11 rounded-xl px-3 ring-1 ring-slate-500" onClick={() => setHistory(!history)}>
          {history ? 'Trực tiếp' : 'Lịch sử'}</button>
        <button className="min-h-11 text-sm" onClick={phone.disconnect}>Ngắt ghép</button>
      </div>}
    </header>
    {(phone.problem || error) && <p role="alert" className="bg-red-50 px-4 py-3 text-red-900">{phone.problem || error}</p>}
    {!phone.paired ? <div className="m-auto w-full max-w-md overflow-y-auto p-5">
      <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        {phone.connecting || phone.token ? <h2 role="status" className="text-xl font-semibold">Đang kết nối…</h2> : <>
          <h2 className="text-2xl font-semibold">Quét mã QR để tham gia</h2>
          <p className="text-slate-600">Chọn “Ghép điện thoại” trên thiết bị chính, sau đó quét mã bằng camera điện thoại.</p>
          {secure !== undefined && !publicPage && <form className="space-y-2 border-t border-slate-200 pt-4" onSubmit={e => {
            e.preventDefault(); setError(''); void phone.connect({code: pin}); setPin('');
          }}>
            <label htmlFor="pin" className="font-medium">Hoặc nhập mã 6 số</label>
            <div className="flex gap-2">
              <input id="pin" inputMode="numeric" autoComplete="one-time-code" placeholder="Mã 6 số" value={pin}
                onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 text-xl"/>
              <button className="min-h-12 rounded-xl bg-teal-700 px-4 font-semibold text-white disabled:bg-slate-500" disabled={pin.length !== 6}>Ghép nối</button>
            </div>
          </form>}
        </>}
      </section>
    </div> : <>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {history ? <>
          {!messages.length && <p>Chưa có tin nhắn.</p>}
          {messages.map(m => <MessageCard key={m.id} message={m} compact/>)}
        </> : <>
          <section aria-live="polite" className="rounded-3xl bg-teal-100 p-5 text-teal-950">
            <p className="text-sm font-semibold text-teal-800">{latest ? 'Tin nhắn mới nhất' : 'Đã ghép điện thoại'}</p>
            <p className="mt-2 whitespace-pre-wrap break-words text-[28px] font-semibold leading-tight">
              {latest ? <MessageText message={latest}/> : 'Chờ tin nhắn đầu tiên'}
            </p>
          </section>
          {live && <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h2 className="font-semibold">Ký hiệu</h2><p role="status" className="text-sm text-slate-600">
                {live.connected ? formatUserFacingState(live.running, live.draining, live.state) : 'Đang kết nối lại…'}</p></div>
            </div>
            {(live.running || live.glosses.length > 0) && <LiveGlossPicker key={live.session} glosses={live.glosses}
              onPickCandidate={(id, candidate) => void control({ kind: 'pick', session: live.session, id, label: candidate.label_id })}
              emptyText="Chờ ký hiệu mới…"/>}
          </section>}
        </>}
      </div>
      <footer className="shrink-0 border-t border-slate-200 bg-white p-4">
        {secure ? <PhoneRecorder key={phone.token} token={phone.token} maxSeconds={limit} send={phone.send}/>
          : <p className="text-slate-700">Mở Đồng hành qua HTTPS để dùng micro điện thoại.</p>}
      </footer>
    </>}
  </main>;
}
