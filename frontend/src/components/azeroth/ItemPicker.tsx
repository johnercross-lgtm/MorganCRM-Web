'use client';

import { useState } from 'react';

import { azeroth, type MarketList } from '@/lib/azeroth';

export interface PickedItem { itemId: number; name: string }

/** Search by name or id among the items of the auction; the choice is shown in the field. */
export function ItemPicker({ value, onChange, placeholder = 'название (английское) или номер' }: { value: PickedItem | undefined; onChange: (item: PickedItem | undefined) => void; placeholder?: string }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<PickedItem[]>([]);
  const lookup = async (next: string) => {
    setText(next);
    onChange(undefined);
    if (next.trim().length < 2) { setFound([]); return; }
    try { const r = await azeroth.get<MarketList>(`/market/items?q=${encodeURIComponent(next.trim())}&limit=8&sort=name&dir=asc`); setFound(r.items.map((i) => ({ itemId: i.itemId, name: i.name }))); } catch { setFound([]); }
  };
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      <input className="az-input" value={value ? value.name : text} onChange={(e) => void lookup(e.target.value)} placeholder={placeholder} />
      {!value && found.length > 0 && (
        <div className="az-list">{found.map((f) => <button key={f.itemId} type="button" className="az-btn sm" style={{ justifyContent: 'flex-start' }} onClick={() => { onChange(f); setFound([]); setText(''); }}>{f.name}</button>)}</div>
      )}
    </div>
  );
}
