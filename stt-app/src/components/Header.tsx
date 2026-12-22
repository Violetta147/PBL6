'use client';

import React from 'react';
import { CameraIcon } from './Icons';

export interface SystemStatusBadge {
  state: string;
  ledColor: string;
  label: string;
  detail?: string;
}

const LED_DOT_STYLES: Record<string, string> = {
  red: 'bg-red-500 border-red-200 text-red-900 bg-red-50',
  purple: 'bg-purple-500 border-purple-200 text-purple-900 bg-purple-50',
  blue: 'bg-blue-500 border-blue-200 text-blue-900 bg-blue-50',
  yellow: 'bg-amber-400 border-amber-200 text-amber-900 bg-amber-50',
  green: 'bg-emerald-500 border-emerald-200 text-emerald-900 bg-emerald-50',
  off: 'bg-slate-400 border-slate-200 text-slate-700 bg-slate-50',
};

const LED_DOT_BG: Record<string, string> = {
  red: 'bg-red-500',
  purple: 'bg-purple-500',
  blue: 'bg-blue-500',
  yellow: 'bg-amber-400',
  green: 'bg-emerald-500',
  off: 'bg-slate-400',
};

interface HeaderProps {
  onOpenHistory?: () => void;
  onOpenSettings?: () => void;
  phone: React.ReactNode;
  systemStatus?: SystemStatusBadge | null;
  isSigning?: boolean;
  isSigningBusy?: boolean;
  onToggleSigning?: () => void;
}

export function Header({
  onOpenHistory,
  onOpenSettings,
  phone,
  systemStatus,
  isSigning = false,
  isSigningBusy = false,
  onToggleSigning,
}: HeaderProps) {
  return (
    <header className="flex w-full shrink-0 items-center justify-between gap-2 border-b border-[#BAC5D0] bg-white px-2 py-2 sm:px-4 min-[900px]:landscape:h-[64px]">
      {/* Left button: Hội thoại */}
      <div className="flex items-center select-none">
        <button
          type="button"
          onClick={onOpenHistory}
          className="flex min-h-[44px] min-w-[44px] items-center justify-center whitespace-nowrap rounded-xl border border-[#BAC5D0] bg-white px-2.5 py-2 text-[15px] font-semibold text-[#273D53] transition-colors hover:bg-[#F5F7F9] focus-visible:outline-2 focus-visible:outline-[#273D53] sm:px-4 sm:text-[18px]"
          aria-label="Mở danh sách hội thoại"
          data-testid="history-button"
        >
          Hội thoại
        </button>
      </div>

      {phone}
      {systemStatus && (
        <span
          data-testid="system-status-pill"
          title={systemStatus.detail || systemStatus.label}
          className={`hidden min-[640px]:inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[13px] font-semibold ${
            LED_DOT_STYLES[systemStatus.ledColor] || LED_DOT_STYLES.off
          }`}
        >
          <span
            aria-hidden="true"
            className={`size-2.5 shrink-0 rounded-full ${LED_DOT_BG[systemStatus.ledColor] || LED_DOT_BG.off}`}
          />
          <span className="max-w-[200px] truncate">{systemStatus.label}</span>
        </span>
      )}
      <div className="flex shrink-0 items-center justify-end gap-1.5 select-none sm:gap-2">
        {isSigning && onToggleSigning && (
          <button
            type="button"
            onClick={onToggleSigning}
            disabled={isSigningBusy}
            data-testid="slr-toggle-button"
            aria-label="Dừng nhận dạng ký hiệu"
            className="flex min-h-12 items-center gap-2 whitespace-nowrap rounded-xl bg-red-700 px-3 font-semibold text-white disabled:opacity-50"
          >
            <CameraIcon size={18} />
            Dừng ký
          </button>
        )}
        <button
          type="button"
          onClick={onOpenSettings}
          className="flex min-h-[44px] min-w-[44px] items-center justify-center whitespace-nowrap rounded-xl border border-[#BAC5D0] bg-white px-2.5 py-2 text-[15px] font-semibold text-[#273D53] transition-colors hover:bg-[#F5F7F9] focus-visible:outline-2 focus-visible:outline-[#273D53] sm:px-4 sm:text-[18px]"
          aria-label="Mở cài đặt"
          data-testid="settings-button"
        >
          Cài đặt
        </button>
      </div>
    </header>
  );
}
