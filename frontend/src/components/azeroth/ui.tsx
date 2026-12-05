'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, LoaderCircle } from 'lucide-react';

import { formatCopper, iconURL, qualityColor, tone } from '@/lib/azeroth';

/** Loads once and on demand; keeps the previous data while a reload runs, so the table never blinks empty. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[], { every }: { every?: number } = {}) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const loader = useRef(load);
  loader.current = load;
  const run = useCallback(async () => {
    setLoading(true);
    try { setData(await loader.current()); setError(''); } catch (e) { setError(e instanceof Error ? e.message : 'Ошибка'); } finally { setLoading(false); }
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void run(); }, deps);
  useEffect(() => { if (!every) return; const t = setInterval(() => void run(), every); return () => clearInterval(t); }, [every, run]);
  return { data, error, loading, reload: run };
}

export function Money({ value, signed = false, compact = false }: { value: number | null | undefined; signed?: boolean; compact?: boolean }) {
  const cls = signed ? tone(value) : '';
  const text = formatCopper(value, { compact });
  return <span className={cls}>{signed && value && value > 0 ? `+${text}` : text}</span>;
}

export function ItemCell({ name, icon, quality, flag }: { name: string; icon?: string | null; quality?: string | null; flag?: string | null }) {
  const src = iconURL(icon);
  return (
    <span className="az-item" title={name}>
      {src ? <img className="az-icon" src={src} alt="" loading="lazy" width={24} height={24} /> : <span className="az-icon empty" />}
      <b style={{ color: qualityColor(quality) }}>{name}</b>
      {flag && <span className="az-flag" title="Минимальная цена похожа на единичный лот или завышена: расчёт идёт по медиане">{flag}</span>}
    </span>
  );
}

const GRADES: Record<string, string> = { high: 'высокая', ok: 'приемлемая', low: 'низкая', none: 'нет оценки' };
export const Grade = ({ grade }: { grade: string | undefined }) => <span className={`az-grade ${grade ?? 'none'}`}>{GRADES[grade ?? 'none'] ?? grade}</span>;

export function Banner({ children, bad = false }: { children: ReactNode; bad?: boolean }) {
  return <div className={`az-banner ${bad ? 'bad' : ''}`}><AlertTriangle size={15} /><div>{children}</div></div>;
}

export function Empty({ children, busy = false }: { children: ReactNode; busy?: boolean }) {
  return <div className="az-empty">{busy && <LoaderCircle className="az-spin" size={18} />}<div>{children}</div></div>;
}

export function Card({ title, children, className = '' }: { title?: string; children: ReactNode; className?: string }) {
  return <section className={`az-card ${className}`}>{title && <h3>{title}</h3>}{children}</section>;
}

export function Kpi({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return <div className="az-card az-kpi"><small>{label}</small><b>{value}</b>{hint && <span>{hint}</span>}</div>;
}

/** A small SVG line chart. Values are whole copper; the axis labels are real min and max, never decoration. */
export function LineChart({ series, height = 130, label }: { series: { name: string; cls?: string; points: { x: number; y: number | null }[] }[]; height?: number; label?: (v: number) => string }) {
  const width = 400;
  const all = series.flatMap((s) => s.points);
  const values = all.map((p) => p.y).filter((v): v is number => v !== null);
  if (!values.length) return <Empty>Нет точек для графика.</Empty>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const f = label ?? ((v: number) => formatCopper(v, { compact: true }));
  const scaled = series.map((s) => {
    const xs = all.map((p) => p.x);
    const x0 = Math.min(...xs); const x1 = Math.max(...xs);
    const sx = (x: number) => (x1 === x0 ? width / 2 : 4 + ((x - x0) / (x1 - x0)) * (width - 8));
    const sy = (y: number) => (max === min ? height / 2 : height - 6 - ((y - min) / (max - min)) * (height - 12));
    let d = ''; let pen = false;
    for (const p of s.points) { if (p.y === null) { pen = false; continue; } d += `${pen ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`; pen = true; }
    return { ...s, d };
  });
  return (
    <div>
      <svg className="az-chart" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" style={{ height }}>
        {[0.25, 0.5, 0.75].map((t) => <line key={t} className="grid" x1="0" x2={width} y1={height * t} y2={height * t} />)}
        {scaled.map((s) => <path key={s.name} className={s.cls ?? 'line'} d={s.d} />)}
      </svg>
      <div className="az-legend">
        {series.map((s) => <span key={s.name}><i style={{ background: s.cls === 'line2' ? 'var(--az-blue)' : 'var(--az-gold)' }} />{s.name}</span>)}
        <span style={{ marginLeft: 'auto' }}>мин {f(min)} · макс {f(max)}</span>
      </div>
    </div>
  );
}

/** Cumulative depth of the order book: units available up to each price. */
export function DepthChart({ book }: { book: { price: number; cumulative: number }[] }) {
  const width = 400; const height = 130;
  if (!book.length) return <Empty>Стакан не загружен.</Empty>;
  const p0 = book[0].price; const p1 = book[book.length - 1].price;
  const top = book[book.length - 1].cumulative;
  const sx = (p: number) => (p1 === p0 ? width / 2 : 4 + ((p - p0) / (p1 - p0)) * (width - 8));
  const sy = (c: number) => height - 6 - (c / top) * (height - 12);
  let d = `M${sx(p0)},${height - 6}`;
  let prev = 0;
  for (const l of book) { d += `L${sx(l.price).toFixed(1)},${sy(prev).toFixed(1)}L${sx(l.price).toFixed(1)},${sy(l.cumulative).toFixed(1)}`; prev = l.cumulative; }
  d += `L${sx(p1)},${height - 6}Z`;
  return (
    <div>
      <svg className="az-chart" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" style={{ height }}><path className="area" d={d} /></svg>
      <div className="az-legend"><span>от {formatCopper(p0, { compact: true })}</span><span style={{ marginLeft: 'auto' }}>до {formatCopper(p1, { compact: true })} · {top.toLocaleString('ru-RU')} шт.</span></div>
    </div>
  );
}
