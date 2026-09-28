'use client';

import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Link2, Send, Users, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { Chat } from '@/lib/types';

type Props = {
  initialChat?: Chat;
  chatChoices: Chat[];
  primaryMeetURL: string;
  onClose: () => void;
  onSend: (chatID: string, text: string, scheduledFor?: string) => Promise<void>;
  onSaveLink: (url: string) => Promise<void>;
};

type RecipientMode = 'chat' | 'project';
type InviteLanguage = 'uk' | 'ru';

const INVITE_COPY: Record<InviteLanguage, string> = {
  uk: 'Вітаю! Приєднуйтеся, будь ласка, до онлайн-зустрічі.',
  ru: 'Здравствуйте! Подключайтесь, пожалуйста, к онлайн-встрече.',
};

/** One explicit, reviewable invitation flow shared by the CRM card and composer. */
export function MeetingInviteDialog({ initialChat, chatChoices, primaryMeetURL, onClose, onSend, onSaveLink }: Props) {
  const [availableChats, setAvailableChats] = useState(chatChoices);
  const [mode, setMode] = useState<RecipientMode>('chat');
  const [chatID, setChatID] = useState(initialChat?.id ?? chatChoices[0]?.id ?? '');
  const [projectID, setProjectID] = useState(initialChat?.projectID ?? '');
  const [meetURL, setMeetURL] = useState(primaryMeetURL);
  const [language, setLanguage] = useState<InviteLanguage>('uk');
  const [text, setText] = useState(INVITE_COPY.uk);
  const [scheduledFor, setScheduledFor] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;
    void api.chats('all').then((chats) => {
      if (!mounted) return;
      setAvailableChats(chats);
      if (!chatID && chats[0]) setChatID(chats[0].id);
    }).catch(() => undefined);
    return () => { mounted = false; };
  }, []);

  const projects = useMemo(() => {
    const rows = new Map<string, string>();
    for (const chat of availableChats) {
      if (chat.projectID) rows.set(chat.projectID, chat.projectTitle || 'Проект');
    }
    return [...rows].map(([id, title]) => ({ id, title }));
  }, [availableChats]);

  const selectedTargets = useMemo(() => {
    if (mode === 'chat') return availableChats.filter((chat) => chat.id === chatID);
    return availableChats.filter((chat) => chat.projectID === projectID || chat.additionalProjectIDs.includes(projectID));
  }, [availableChats, chatID, mode, projectID]);

  const inviteText = () => [text.trim(), meetURL.trim()].filter(Boolean).join('\n\n');
  const validate = () => {
    if (!selectedTargets.length) return 'Выберите получателя или проект с участниками.';
    try {
      const url = new URL(meetURL.trim());
      if (url.protocol !== 'https:' || url.hostname !== 'meet.google.com') return 'Укажите ссылку Google Meet.';
    } catch { return 'Укажите корректную ссылку Google Meet.'; }
    if (!text.trim()) return 'Добавьте сопроводительный текст.';
    return '';
  };

  const submit = async (schedule = false) => {
    const invalid = validate();
    if (invalid) { setError(invalid); return; }
    let scheduledISO: string | undefined;
    if (schedule) {
      const date = new Date(scheduledFor);
      if (!scheduledFor || Number.isNaN(date.valueOf()) || date <= new Date()) {
        setError('Выберите будущее время отправки.');
        return;
      }
      scheduledISO = date.toISOString();
    }
    setBusy(true);
    setError('');
    try {
      if (meetURL.trim() !== primaryMeetURL) await onSaveLink(meetURL.trim());
      await Promise.all(selectedTargets.map((chat) => onSend(chat.id, inviteText(), scheduledISO)));
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось отправить приглашение.');
    } finally { setBusy(false); }
  };

  return (
    <div className="meeting-invite-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section className="meeting-invite-dialog" role="dialog" aria-modal="true" aria-labelledby="meeting-invite-title">
        <header>
          <div><span className="meeting-invite-kicker">GOOGLE MEET</span><h2 id="meeting-invite-title">Пригласить на встречу</h2></div>
          <button type="button" className="meeting-close" onClick={onClose} disabled={busy} aria-label="Закрыть"><X size={17} /></button>
        </header>

        <div className="meeting-recipient-mode">
          <button type="button" className={mode === 'chat' ? 'active' : ''} onClick={() => setMode('chat')}><Send size={13} /> Человек</button>
          <button type="button" className={mode === 'project' ? 'active' : ''} onClick={() => setMode('project')}><Users size={13} /> Проект</button>
        </div>

        {mode === 'chat' ? (
          <label>Кому<select value={chatID} onChange={(event) => setChatID(event.target.value)}>{availableChats.map((chat) => <option key={chat.id} value={chat.id}>{chat.title}</option>)}</select></label>
        ) : (
          <label>Проект<select value={projectID} onChange={(event) => setProjectID(event.target.value)}><option value="">Выберите проект</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}</select><small>Получат: {selectedTargets.length}</small></label>
        )}

        <label>Мова запрошення<select value={language} onChange={(event) => { const next = event.target.value as InviteLanguage; setLanguage(next); setText(INVITE_COPY[next]); }}><option value="uk">Українська</option><option value="ru">Русский</option></select></label>
        <label>Постоянная ссылка Meet<div className="meeting-link-field"><Link2 size={14} /><input value={meetURL} onChange={(event) => setMeetURL(event.target.value)} inputMode="url" /></div></label>
        <label>Сопроводительный текст<textarea value={text} onChange={(event) => setText(event.target.value)} rows={3} /></label>
        <label>Отправить позже <span className="meeting-optional">необязательно</span><div className="meeting-schedule-field"><CalendarClock size={14} /><input type="datetime-local" value={scheduledFor} onChange={(event) => setScheduledFor(event.target.value)} /></div></label>
        {error && <p className="meeting-error" role="status">{error}</p>}
        <footer><button type="button" className="meeting-secondary" onClick={onClose} disabled={busy}>Отмена</button><button type="button" className="meeting-primary" onClick={() => void submit(false)} disabled={busy}>Отправить сейчас</button>{scheduledFor && <button type="button" className="meeting-primary" onClick={() => void submit(true)} disabled={busy}>Отправить по времени</button>}</footer>
      </section>
    </div>
  );
}
