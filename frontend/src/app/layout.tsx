import type { Metadata } from 'next';
import './globals.css';
import './instagram-formatter.css';
import './client-card.css';

export const metadata: Metadata = {
  title: 'Morgan CRM',
  description: 'Рабочее пространство Morgan CRM для Telegram и клиентских процессов.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Light from the first paint; the workspace switches to dark only if that was chosen.
  return <html lang="ru" data-theme="light"><body>{children}</body></html>;
}
