'use client';

import React from 'react';
import { CameraIcon } from './Icons';

interface HeaderProps {
  onOpenHistory?: () => void;
  onOpenSettings?: () => void;
  phone: React.ReactNode;
  isSigning?: boolean;
  isSigningBusy?: boolean;
  onToggleSigning?: () => void;
}

export function Header({
  onOpenHistory,
  onOpenSettings,
  phone,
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

      {!isSigning && phone}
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
