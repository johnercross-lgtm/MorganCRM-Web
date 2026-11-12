import type { Metadata, Viewport } from 'next';
import './globals.css';
import './instagram-formatter.css';
import './client-card.css';

export const metadata: Metadata = {
  title: 'Morgan CRM',
  description: 'Рабочее пространство Morgan CRM для Telegram и клиентских процессов.',
};

// A workspace, not a document: no pinch-zoom; inputs are 16px so focusing one does not zoom either.
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, userScalable: false, viewportFit: 'cover' };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Light from the first paint; the workspace switches to dark only if that was chosen.
  return <html lang="ru" data-theme="light"><body>{children}</body></html>;
}
