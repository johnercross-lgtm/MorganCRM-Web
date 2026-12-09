import type { Metadata, Viewport } from 'next';
import './globals.css';
import './instagram-formatter.css';
import './instagram-collage.css';
import './agents.css';
import './focus-calendar.css';
import './bots.css';
import './whatsapp.css';
import './azeroth.css';
import './aiproject.css';
import './materials.css';
import './client-card.css';

export const metadata: Metadata = {
  title: 'Morgan CRM',
  description: 'Рабочее пространство Morgan CRM для Telegram и клиентских процессов.',
  // Added to the home screen, the page runs full screen and draws under the status bar.
  manifest: '/manifest.webmanifest',
  other: { 'apple-mobile-web-app-capable': 'yes' },
  appleWebApp: { capable: true, title: 'Morgan CRM', statusBarStyle: 'black-translucent' },
};

// A workspace, not a document: no pinch-zoom; inputs are 16px so focusing one does not zoom either.
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, userScalable: false, viewportFit: 'cover',
  // The status bar takes the page's own colour instead of a black plate.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f7f8fa' },
    { media: '(prefers-color-scheme: dark)', color: '#0d0d0d' },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Light from the first paint; the workspace switches to dark only if that was chosen.
  return <html lang="ru" data-theme="light"><body>{children}</body></html>;
}
