'use client';

import { useEffect, useState } from 'react';
import { Copy, FileText, Loader2 } from 'lucide-react';

import { api } from '@/lib/api';
import { copyText } from '@/lib/azerothShare';
import type { Message } from '@/lib/types';

let premiumCache: boolean | undefined;
const waiters = new Set<(value: boolean) => void>();

/** Telegram Premium status of the signed-in account (speech-to-text needs it). */
export function usePremium(): boolean | undefined {
  const [premium, setPremium] = useState<boolean | undefined>(premiumCache);
  useEffect(() => {
    waiters.add(setPremium);
    if (premiumCache === undefined) {
      void api.status().then((status) => { premiumCache = Boolean(status.isPremium); waiters.forEach((cb) => cb(premiumCache!)); }).catch(() => undefined);
    }
    return () => { waiters.delete(setPremium); };
  }, []);
  return premium;
}

/** Telegram's own voice-to-text under a voice note or a video note. */
export function Transcript({ message }: { message: Message }) {
  const media = message.media;
  const premium = usePremium();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const state = media?.transcriptState;
  const pending = state === 'pending';
  useEffect(() => { if (state && state !== 'pending') setBusy(false); }, [state]);
  if (!media || media.fileID?.startsWith('wa:')) return null; // WhatsApp has no Telegram speech-to-text

  const run = async () => {
    setBusy(true); setError('');
    try { await api.transcribeMessage(message.chatID, message.id); }
    catch (failure) { setBusy(false); setError(failure instanceof Error ? failure.message : 'Не удалось запросить расшифровку.'); }
  };

  if (state === 'text' && media.transcript) {
    return (
      <div className="transcript">
        <p>{media.transcript}</p>
        <button type="button" onClick={() => void copyText(media.transcript ?? '').then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })} title="Скопировать текст"><Copy size={12} /> {copied ? 'Скопировано' : 'Копировать'}</button>
      </div>
    );
  }
  if (pending || busy) {
    return <div className="transcript"><span className="transcript-wait"><Loader2 size={12} className="spin" /> Расшифровываю…</span>{media.transcript && <p>{media.transcript}</p>}</div>;
  }
  if (premium === false) {
    return <div className="transcript"><span className="transcript-note" title="Расшифровка работает только с Telegram Premium">Расшифровка — только с Telegram Premium</span></div>;
  }
  return (
    <div className="transcript">
      <button type="button" onClick={() => void run()} title="Расшифровать средствами Telegram (Premium)"><FileText size={12} /> Расшифровать</button>
      {(error || state === 'error') && <span className="transcript-err">{error || media.transcriptError || 'Не удалось распознать речь.'}</span>}
    </div>
  );
}
