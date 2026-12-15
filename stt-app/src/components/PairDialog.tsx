'use client';

import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import type { Invitation } from '../lib/companion';

export function PairDialog({ invite, mail, onEmail, onHide, onCancel }: {
  invite: Invitation; mail: string; onEmail: () => void; onHide: () => void; onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(timer); el.close(); };
  }, []);
  const remaining = Math.max(0, Math.ceil((invite.expires - now) / 1000));
  return <dialog ref={dialog} aria-labelledby="pair-title" onCancel={onHide}
    className="m-auto max-h-[94dvh] w-[min(92vw,650px)] overflow-y-auto rounded-3xl bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/50">
    <div className="flex items-center justify-between gap-2">
      <h2 id="pair-title" className="text-2xl font-bold">Ghép điện thoại</h2>
      <button className="min-h-12 rounded-xl px-4 font-semibold text-teal-800 hover:bg-teal-50" onClick={onHide}>Thu gọn</button>
    </div>
    <div className="mt-3 grid items-center gap-5 min-[600px]:grid-cols-[240px_1fr]">
      <div className="mx-auto rounded-2xl border border-slate-200">
        <QRCodeSVG data-testid="pair-qr" value={invite.url} size={238} level="M" marginSize={4} title="Mã QR dùng một lần"/>
      </div>
      <div className="space-y-3">
        <p className="text-xl font-semibold">Quét mã bằng camera điện thoại</p>
        <p className="text-slate-600">{invite.publicLink ? 'Mở liên kết để tham gia hội thoại này.' :
          'Dùng cùng mạng Wi-Fi với thiết bị chính. Điện thoại cần tin cậy chứng chỉ của Pi.'}</p>
        <p className="text-sm text-slate-600">{new URL(invite.url).host}</p>
        {!invite.publicLink && <p>Mã nhập tay <strong className="ml-2 text-xl tracking-widest" data-testid="pair-code">{invite.code}</strong></p>}
        <p role="timer" className="font-semibold tabular-nums text-teal-800">Còn {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')} · Dùng một lần</p>
      </div>
    </div>
    {mail && <p role="status" className="mt-3 text-sm">{mail}</p>}
    <div className="mt-4 flex flex-wrap justify-between gap-2 border-t border-slate-200 pt-3">
      <button className="min-h-12 rounded-xl px-4 font-semibold text-red-800" onClick={onCancel}>Hủy lời mời</button>
      {invite.email && <button className="min-h-12 rounded-xl bg-teal-700 px-4 font-semibold text-white" disabled={mail === 'Đang gửi…'} onClick={onEmail}>
        {mail ? 'Gửi lại email' : 'Gửi email'}</button>}
    </div>
  </dialog>;
}
