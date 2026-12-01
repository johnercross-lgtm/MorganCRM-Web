'use client';

import { useState } from 'react';
import { AtSign, ChevronLeft, ContactRound, Bookmark, Columns2, ExternalLink, FileDown, Flag, GalleryVerticalEnd, Folder, Hash, Minus, MoreHorizontal, Pin, X } from 'lucide-react';
import { ChatMenu, type ChatActions } from './ChatMenu';
import { FloatingPanel, useAnchoredMenu } from './ui/Menu';
import { ChatAvatar } from './ChatAvatar';
import { api } from '@/lib/api';
import { loadChatParticipants, requestMention } from '@/lib/participants';
import { usePeople } from '@/lib/people-context';
import {
  chatFolders, CHAT_KIND_TITLES, lookup, PRIORITY_TITLES, presenceText, statusOf, vocabularyTitle,
} from '@/lib/crm';
import type { Chat, ChatDetails, ChatParticipant, CRMCatalog, FocusScheduledMessage } from '@/lib/types';

/**
 * The conversation's own title bar: who this is according to Telegram, and
 * where it sits in the CRM. Kept to two lines — the full card is the
 * inspector's job, and a header that grows is a header nobody reads.
 */
export function ConversationHeader({ chat, catalog, details, typing, actions, onMinimize, onClose, onExport, onOpenBeside, onMaterials }: {
  chat: Chat;
  catalog: CRMCatalog;
  details?: ChatDetails;
  typing?: string;
  actions: ChatActions;
  onClose?: () => void;
  onMinimize?: () => void;
  /** Opens the history export. */
  onExport?: () => void;
  /** Lets the user pick a chat to open beside this one. */
  onOpenBeside?: () => void;
  /** Opens the panel of media, files, music, voice notes, links and shared groups. */
  onMaterials?: () => void;
}) {
  const menu = useAnchoredMenu();
  const participantsMenu = useAnchoredMenu();
  const people = usePeople();
  const scheduledMenu = useAnchoredMenu();

  const [participants, setParticipants] = useState<ChatParticipant[]>([]);
  const [participantsState, setParticipantsState] = useState('');

  const [scheduledMessages, setScheduledMessages] = useState<FocusScheduledMessage[]>([]);
  const [scheduledState, setScheduledState] = useState('');
  const [editingScheduledID, setEditingScheduledID] = useState<string>();
  const [scheduledEditText, setScheduledEditText] = useState('');
  const [scheduledEditTime, setScheduledEditTime] = useState('');
  const [scheduledBusyID, setScheduledBusyID] = useState<string>();
  const status = statusOf(chat, catalog.statuses);
  const folders = chatFolders(chat, catalog.folders);
  const tags = lookup(catalog.tags, chat.tagIDs);
  const labels = lookup(catalog.labels, chat.labelIDs);

  const presence = presenceText(details?.presence, details?.lastSeenAt, details?.memberCount, details?.onlineMemberCount);
  const subtitle = typing
    ? `${typing} печатает…`
    : presence ?? (chat.username ? `@${chat.username}` : CHAT_KIND_TITLES[chat.kind] ?? 'Telegram');
  const isGroup = chat.kind === 'basicGroup' || chat.kind === 'supergroup';

  const openParticipants = (target: HTMLButtonElement) => {
    setParticipantsState('Загружаю участников…');
    participantsMenu.openBelow(target);
    void loadChatParticipants(chat.id).then((items) => {
      setParticipants(items);
      setParticipantsState(items.length ? '' : 'Telegram не вернул список участников.');
    }).catch((error) => setParticipantsState(error instanceof Error ? error.message : 'Не удалось загрузить участников.'));
  };

  const openScheduledMessages = (target: HTMLButtonElement) => {
    setScheduledState('Загружаю отложенные сообщения…');
    scheduledMenu.openBelow(target);

    void api.scheduledMessages(chat.id).then((items) => {
      setScheduledMessages(items);
      setScheduledState(items.length ? '' : 'Отложенных сообщений нет.');
    }).catch((error) => {
      setScheduledState(error instanceof Error ? error.message : 'Не удалось загрузить отложенные сообщения.');
    });
  };

  const toDateTimeLocal = (value: string | number | Date) => {
    const date = value instanceof Date ? value : new Date(value);
    const offset = date.getTimezoneOffset();
    return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 16);
  };

  const beginScheduledEdit = (item: FocusScheduledMessage) => {
    setEditingScheduledID(item.id);
    setScheduledEditText(item.text);
    setScheduledEditTime(toDateTimeLocal(item.scheduledFor));
    setScheduledState('');
  };

  const saveScheduledEdit = async (item: FocusScheduledMessage) => {
    const body = scheduledEditText.trim();
    const date = new Date(scheduledEditTime);

    if (!body) {
      setScheduledState('Текст сообщения не может быть пустым.');
      return;
    }

    if (!scheduledEditTime || Number.isNaN(date.valueOf()) || date <= new Date()) {
      setScheduledState('Выбери корректное время в будущем.');
      return;
    }

    setScheduledBusyID(item.id);
    setScheduledState('');

    try {
      if (body !== item.text) {
        await api.editMessage(chat.id, item.id, body);
      }

      await api.editScheduledMessageTime(
        chat.id,
        item.id,
        date.toISOString(),
      );

      const items = await api.scheduledMessages(chat.id);
      setScheduledMessages(items);
      setScheduledState(items.length ? '' : 'Отложенных сообщений нет.');
      setEditingScheduledID(undefined);
    } catch (error) {
      setScheduledState(
        error instanceof Error
          ? error.message
          : 'Не удалось изменить отложенное сообщение.',
      );
    } finally {
      setScheduledBusyID(undefined);
    }
  };

  const deleteScheduledMessage = async (item: FocusScheduledMessage) => {
    if (!window.confirm('Удалить это отложенное сообщение?')) return;

    setScheduledBusyID(item.id);
    setScheduledState('');

    try {
      await api.deleteMessage(chat.id, item.id, true);

      const items = await api.scheduledMessages(chat.id);
      setScheduledMessages(items);
      setScheduledState(items.length ? '' : 'Отложенных сообщений нет.');

      if (editingScheduledID === item.id) {
        setEditingScheduledID(undefined);
      }
    } catch (error) {
      setScheduledState(
        error instanceof Error
          ? error.message
          : 'Не удалось удалить отложенное сообщение.',
      );
    } finally {
      setScheduledBusyID(undefined);
    }
  };

  return (
    <header className="conversation-header">
      {onClose && (
        <button type="button" className="mobile-only mobile-back" aria-label="Назад к списку" onClick={onClose}>
          <ChevronLeft size={22} />
        </button>
      )}
      <div className="conversation-person">
        <ChatAvatar id={chat.id} title={chat.title} fileID={chat.avatarFileID} />
        <div className="conversation-identity">
          <strong>{chat.title}</strong>
          {isGroup && details?.memberCount ? (
            <button type="button" className="participants-trigger" onClick={(event) => openParticipants(event.currentTarget)}>{subtitle}</button>
          ) : (
            <small className={typing ? 'typing' : details?.presence === 'online' ? 'online' : undefined}>{subtitle}</small>
          )}
        </div>
      </div>

      <button
        type="button"
        className="mobile-card-button"
        aria-label="Карточка клиента"
        onClick={() => window.dispatchEvent(new Event('morgancrm:mobile-card'))}
      >
        <ContactRound size={19} />
      </button>
      <div className="conversation-crm">
        {chat.hasScheduledMessages && (
          <button
            type="button"
            className="header-chip scheduled"
            title="Открыть отложенные сообщения"
            onClick={(event) => openScheduledMessages(event.currentTarget)}
          >
            ✈ Отложено
          </button>
        )}
        {chat.isFocusPinned && <span className="header-chip focus"><Pin size={11} /> В Фокусе</span>}
        {chat.priority !== 'none' && (
          <span className={`header-chip priority-${chat.priority}`}><Flag size={11} /> {PRIORITY_TITLES[chat.priority]}</span>
        )}
        {status && status.role !== 'none' && <span className={`status-badge tone-${status.color}`}>{status.title}</span>}
        {folders[0] && (
          <span className={`row-chip tone-${folders[0].color}`} title={folders.map((f) => f.title).join(', ')}>
            <Folder size={10} />{folders[0].title}{folders.length > 1 ? ` +${folders.length - 1}` : ''}
          </span>
        )}
        {labels.slice(0, 2).map((label) => (
          <span key={label.id} className={`row-chip tone-${label.color}`}><Bookmark size={10} />{label.title}</span>
        ))}
        {tags.slice(0, 3).map((tag) => (
          <span key={tag.id} className={`row-chip tone-${tag.color}`}><Hash size={10} />{vocabularyTitle(tag.title)}</span>
        ))}
        {chat.visibility !== 'included' && (
          <span className="header-chip warn">
            {chat.visibility === 'excluded' ? 'Исключён из CRM' : 'Не разобран'}
          </span>
        )}
        {onMinimize && (
          <button
            type="button"
            className="icon-button conversation-minimize-button"
            aria-label="Свернуть диалог"
            title="Свернуть в круг"
            onClick={onMinimize}
          >
            <Minus size={17} />
          </button>
        )}

        {onClose && (
          <button
            type="button"
            className="icon-button conversation-close-button"
            aria-label="Закрыть диалог"
            title="Закрыть диалог"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        )}

        {onOpenBeside && (
          <button
            type="button"
            className="icon-button conversation-split-button"
            aria-label="Открыть другой чат рядом"
            title="Открыть рядом — выберите чат в списке (или ⌘-клик по чату)"
            onClick={onOpenBeside}
          >
            <Columns2 size={16} />
          </button>
        )}

        {onMaterials && (
          <button
            type="button"
            className="icon-button conversation-materials-button"
            aria-label="Медиа, файлы и ссылки чата"
            title="Медиа, файлы, музыка, голосовые, ссылки"
            onClick={onMaterials}
          >
            <GalleryVerticalEnd size={16} />
          </button>
        )}

        {onExport && (
          <button
            type="button"
            className="icon-button conversation-export-button"
            aria-label="Выгрузить историю чата"
            title="Выгрузить историю — всю или за период"
            onClick={onExport}
          >
            <FileDown size={16} />
          </button>
        )}

        <button
          type="button"
          className="icon-button conversation-menu-button"
          aria-label="Действия с чатом"
          onClick={(event) => menu.openBelow(event.currentTarget)}
        >
          <MoreHorizontal size={17} />
        </button>
      </div>

      {scheduledMenu.at && (
        <FloatingPanel at={scheduledMenu.at} onClose={scheduledMenu.close} align="end">
          <div className="participants-panel scheduled-panel">
            <strong>Отложенные сообщения</strong>

            {scheduledState && <p>{scheduledState}</p>}

            {scheduledMessages.map((item) => {
              const editing = editingScheduledID === item.id;
              const busy = scheduledBusyID === item.id;

              return (
                <div key={item.id} className="scheduled-panel-row">
                  {editing ? (
                    <div className="scheduled-edit">
                      <textarea
                        value={scheduledEditText}
                        onChange={(event) => setScheduledEditText(event.target.value)}
                        disabled={busy}
                      />

                      <input
                        type="datetime-local"
                        value={scheduledEditTime}
                        onChange={(event) => setScheduledEditTime(event.target.value)}
                        disabled={busy}
                      />

                      <div className="scheduled-panel-actions">
                        <button
                          type="button"
                          onClick={() => void saveScheduledEdit(item)}
                          disabled={busy}
                        >
                          Сохранить
                        </button>

                        <button
                          type="button"
                          onClick={() => setEditingScheduledID(undefined)}
                          disabled={busy}
                        >
                          Отмена
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="scheduled-panel-copy">
                        <b>{item.text}</b>
                        <small>
                          {new Intl.DateTimeFormat('ru-RU', {
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          }).format(new Date(item.scheduledFor))}
                        </small>
                      </div>

                      <div className="scheduled-panel-actions">
                        <button
                          type="button"
                          onClick={() => beginScheduledEdit(item)}
                          disabled={busy}
                        >
                          Редактировать
                        </button>

                        <button
                          type="button"
                          onClick={() => void deleteScheduledMessage(item)}
                          disabled={busy}
                        >
                          Удалить
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </FloatingPanel>
      )}

      {menu.at && (
        <FloatingPanel at={menu.at} onClose={menu.close} align="end">
          <ChatMenu chat={chat} catalog={catalog} actions={actions} onClose={menu.close} />
        </FloatingPanel>
      )}
      {participantsMenu.at && (
        <FloatingPanel at={participantsMenu.at} onClose={participantsMenu.close}>
          <div className="participants-panel">
            <strong>Участники</strong>
            {participantsState && <p>{participantsState}</p>}
            {participants.map((participant) => {
              const isMe = participant.id === people.me?.userID;
              return (
                <div key={participant.id} className="participant-row">
                  <button
                    type="button"
                    className="participant-open"
                    disabled={isMe}
                    title={isMe ? 'Это вы' : 'Открыть личный чат'}
                    onClick={() => { participantsMenu.close(); void people.openPerson({ userID: participant.id, name: participant.name }); }}
                  >
                    <ChatAvatar id={participant.id} title={participant.name} fileID={participant.avatarFileID} />
                    <span>
                      <b>{participant.name}{isMe ? ' · вы' : ''}</b>
                      <small>{participant.username ? `@${participant.username}` : 'без @username'}{participant.isBot ? ' · бот' : ''}</small>
                    </span>
                  </button>
                  {!isMe && (
                    <span className="participant-actions">
                      <button
                        type="button"
                        title="Упомянуть в сообщении"
                        aria-label={`Упомянуть ${participant.name}`}
                        onClick={() => { participantsMenu.close(); requestMention(chat.id, participant); }}
                      >
                        <AtSign size={14} />
                      </button>
                      {participant.username && (
                        <a
                          href={`https://t.me/${participant.username}`}
                          target="_blank"
                          rel="noreferrer"
                          title="Открыть профиль в Telegram"
                          aria-label={`Профиль ${participant.name} в Telegram`}
                        >
                          <ExternalLink size={13} />
                        </a>
                      )}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </FloatingPanel>
      )}
    </header>
  );
}
