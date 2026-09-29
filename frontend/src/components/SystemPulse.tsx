'use client';

import { useEffect, useState } from 'react';
import { Activity, Cpu, MemoryStick } from 'lucide-react';
import { api } from '@/lib/api';
import type { SystemSnapshot } from '@/lib/types';

const thermalLabels: Record<string, string> = {
  normal: 'Норма',
  warm: 'Нагревается',
  hot: 'Высокая нагрузка',
  critical: 'Перегрев',
  unknown: 'Нет данных',
};

export function SystemPulse() {
  const [data, setData] = useState<SystemSnapshot>();
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;

    const refresh = async () => {
      try {
        const result = await api.systemMonitor();
        if (active) {
          setData(result);
          setError(false);
        }
      } catch {
        if (active) setError(true);
      }
    };

    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const cpu = data?.cpuPercent;
  const ram = data && data.memoryTotal > 0
    ? data.memoryUsed / data.memoryTotal * 100
    : 0;

  return (
    <section className="system-pulse">
      <div className="system-pulse-heading">
        <span><Activity size={15} /> Пульс MacBook</span>
        <span className={error ? 'pulse-offline' : 'pulse-online'}>
          {error ? 'Нет связи' : data ? 'LIVE' : 'Подключение'}
        </span>
      </div>

      <div className="pulse-metric">
        <div className="pulse-metric-label">
          <span><Cpu size={15} /> Процессор</span>
          <strong>{cpu == null ? '—' : `${cpu.toFixed(0)}%`}</strong>
        </div>
        <div className="pulse-track">
          <div style={{ width: `${cpu ?? 0}%` }} />
        </div>
      </div>

      <div className="pulse-metric">
        <div className="pulse-metric-label">
          <span><MemoryStick size={15} /> Память</span>
          <strong>{data ? `${ram.toFixed(0)}%` : '—'}</strong>
        </div>
        <div className="pulse-track">
          <div style={{ width: `${ram}%` }} />
        </div>
        <small>
          {data
            ? `${(data.memoryUsed / 1073741824).toFixed(1)} / ${(data.memoryTotal / 1073741824).toFixed(1)} ГБ`
            : 'Ожидание данных'}
        </small>
      </div>

      <div className="pulse-thermal">
        Состояние Mac
        <strong>{thermalLabels[data?.thermalState ?? 'unknown']}</strong>
      </div>
    </section>
  );
}
