import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Morgan CRM',
  description: 'Рабочее пространство Morgan CRM для Telegram и клиентских процессов.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ru"><body>{children}</body></html>;
}
