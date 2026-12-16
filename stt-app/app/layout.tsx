import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'PBL6 · Hội thoại', description: 'Hội thoại bằng ký hiệu, chữ viết và giọng nói.' };
export const viewport: Viewport = { interactiveWidget: 'resizes-content' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="vi"><body>{children}</body></html>;
}
