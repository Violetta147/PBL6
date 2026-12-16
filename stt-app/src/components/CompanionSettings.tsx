'use client';

import { useEffect, useState } from 'react';
import { companionRequest } from '../lib/companion';

type Settings = { enabled: boolean; recipient: string; ready: boolean; origin: string };
export function CompanionSettings() {
  const [saved, setSaved] = useState<Settings>();
  const [recipient, setRecipient] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  function apply(value: Settings) {
    setSaved(value);
    setRecipient(value.recipient);
    setEnabled(value.enabled);
  }
  useEffect(() => {
    void companionRequest<Settings>('preferences', '').then(apply).catch(() => setError('Không tải được cài đặt.'));
  }, []);
  async function commit(test = false) {
    setError(''); setMessage(''); setBusy(true);
    try {
      const data = await companionRequest<Settings>(test ? 'test' : 'save', '', { enabled, recipient: recipient.trim() });
      apply(data);
      setMessage(test ? 'Đã chuyển thư thử cho dịch vụ email.' : 'Đã lưu cài đặt Đồng hành.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thực hiện được.'); }
    finally { setBusy(false); }
  }
  const dirty = !!saved && (enabled !== saved.enabled || recipient !== saved.recipient);
  return <form className="mx-auto max-w-3xl space-y-4 rounded-2xl border border-slate-300 bg-white p-4 text-slate-900"
    onSubmit={e => { e.preventDefault(); void commit(); }} onChange={() => { setMessage(''); setError(''); }}>
    <h2 className="text-2xl font-bold">Thiết bị đồng hành</h2>
    <div className="rounded-xl bg-teal-50 p-3 text-teal-950">
      <p className="text-lg font-semibold">Ghép bằng mã QR · Mặc định</p>
      <p className="mt-1">Chọn “Ghép điện thoại” để mời một người tham gia trong 5 phút.</p>
      {saved && <p className="mt-2 break-all text-sm">{saved.origin}/companion</p>}
    </div>
    <label className="flex min-h-12 items-center justify-between gap-4 text-lg font-semibold">
      Tự động gửi lời mời qua email
      <input className="size-6 shrink-0 accent-teal-700" type="checkbox" checked={enabled}
        disabled={busy || (!saved?.ready && !enabled)} onChange={e => setEnabled(e.target.checked)}/>
    </label>
    <p className="text-slate-600">Chỉ bật trên thiết bị cá nhân. Người nhận có thể xem tin nhắn và điều khiển phiên ký trong hội thoại mới.</p>
    {saved && !saved.ready && <p className="rounded-xl bg-amber-50 p-3 text-amber-950">Cần cấu hình tên miền và Email Sending trên Pi trước khi bật email.</p>}
    <label className="block font-semibold">Email người nhận
      <input type="email" className="mt-2 min-h-12 w-full rounded-xl border border-slate-400 px-3 font-normal" autoComplete="off"
        value={recipient} onChange={e => setRecipient(e.target.value)} placeholder="ten@example.com" required={enabled} maxLength={254} disabled={!saved || busy}/>
    </label>
    {error && <p role="alert" className="text-red-800">{error}</p>}
    {message && <p role="status" className="text-teal-800">{message}</p>}
    <div className="flex flex-wrap justify-end gap-3">
      <button type="button" className="min-h-12 rounded-xl border px-4 font-semibold disabled:text-slate-400" disabled={busy || dirty || !saved?.ready || !recipient}
        onClick={() => void commit(true)}>Gửi thử</button>
      <button className="min-h-12 rounded-xl bg-teal-700 px-5 font-semibold text-white disabled:bg-slate-500" disabled={busy || !saved || !dirty}>Lưu cài đặt</button>
    </div>
  </form>;
}
