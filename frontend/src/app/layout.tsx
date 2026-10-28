import type { Metadata } from 'next';
import './globals.css';
import './instagram-formatter.css';
import './client-card.css';

export const metadata: Metadata = {
  title: 'Morgan CRM',
  description: 'Рабочее пространство Morgan CRM для Telegram и клиентских процессов.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ru"><body>{children}</body></html>;
}
