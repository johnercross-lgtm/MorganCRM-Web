'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown, ArrowUp, Check, CheckCheck, Copy, CornerUpLeft, Forward, LoaderCircle,
  MoreHorizontal, Pencil, Send, SmilePlus, Trash2, TriangleAlert, X,
} from 'lucide-react';
import { ConversationHeader } from './ConversationHeader';
import { FloatingPanel, MenuHeading, MenuItem, MenuSeparator, useAnchoredMenu } from './ui/Menu';
import type { ChatActions } from './ChatMenu';
import { api } from '@/lib/api';
import { formatDateTime, formatTime, initials, messagePreview } from '@/lib/crm';
import { isNearBottom, offsetAfterPrepend, rememberViewport, viewportFor } from '@/lib/timeline-behavior';
import type { Chat, ChatDetails, CRMCatalog, DateValue, Message, MessagePage } from '@/lib/types';

type Props = {
  chat: Chat;
  catalog: CRMCatalog;
  details?: ChatDetails;
  typing?: string;
  chatActions: ChatActions;
  page?: MessagePage;
  onEnsureOpen: (chatID: string) => void;
  onPage: (page: MessagePage, direction: 'replace' | 'older' | 'newer') => void;
  onSend: (text: string, replyTo?: string) => Promise<void>;
  onSendMedia: (file: File, caption: string, replyTo?: string) => Promise<void>;
  onReaction: (messageID: string, emoji: string, isChosen: boolean) => Promise<void>;
  viewportMemory: Map<string, number>;
};

/** What Telegram says may be done with one message. Asked, never assumed. */
type MessageCapabilities = { canBeEdited: boolean; canBeDeletedForSelf: boolean; canBeDeletedForAll: boolean };

export function MessageTimeline(props: Props) {
  const { chat, page } = props;
  const chatID = chat.id;
  const messages = page?.messages ?? [];
  const scrollRef = useRef<HTMLDivElement>(null);
  const prependRef = useRef<{ scrollTop: number; scrollHeight: number } | null>(null);
  const newerRequestRef = useRef(false);
  const didInitializeScroll = useRef(false);
  const nearBottomRef = useRef(true);
  const previousLastID = useRef<string | undefined>(undefined);
  const requestedCursors = useRef(new Set<string>());
  const ensureOpen = useRef(props.onEnsureOpen);
  const onPage = useRef(props.onPage);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [historyErrorDirection, setHistoryErrorDirection] = useState<'older' | 'newer'>('older');
  const [reply, setReply] = useState<Message | undefined>();
  const [editing, setEditing] = useState<Message | undefined>();
  const [unseenCount, setUnseenCount] = useState(0);
  const [composerError, setComposerError] = useState('');
  const [quotedContext, setQuotedContext] = useState<{ target: string; page: MessagePage } | undefined>();
  const [capabilities, setCapabilities] = useState<Record<string, MessageCapabilities>>({});
  const [availableReactions, setAvailableReactions] = useState<string[]>([]);

  ensureOpen.current = props.onEnsureOpen;
  onPage.current = props.onPage;

  const virtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 96,
    initialRect: { width: 1200, height: 640 },
    overscan: 10,
    getItemKey: (index) => messages[index]?.id ?? index,
  });

  const virtualRows = virtualizer.getVirtualItems();
  const oldestID = page?.oldestID;

  useEffect(() => {
    ensureOpen.current(chatID);
  }, [chatID]);

  useLayoutEffect(() => {
    if (!messages.length || !scrollRef.current) return;
    const element = scrollRef.current;
    if (!didInitializeScroll.current) {
      const saved = viewportFor(props.viewportMemory, chatID);
      if (saved !== undefined) {
        virtualizer.scrollToOffset(saved, { align: 'start' });
        nearBottomRef.current = isNearBottom(element.scrollHeight, element.scrollTop, element.clientHeight);
      } else {
        virtualizer.scrollToIndex(messages.length - 1, { align: 'end' });
        nearBottomRef.current = true;
      }
      didInitializeScroll.current = true;
      previousLastID.current = messages.at(-1)?.id;
      return;
    }

    const pending = prependRef.current;
    if (pending && oldestID !== undefined) {
      prependRef.current = null;
      requestAnimationFrame(() => {
        const current = scrollRef.current;
        if (!current) return;
        current.scrollTop = offsetAfterPrepend(pending.scrollTop, pending.scrollHeight, current.scrollHeight);
        nearBottomRef.current = isNearBottom(current.scrollHeight, current.scrollTop, current.clientHeight);
      });
      previousLastID.current = messages.at(-1)?.id;
      return;
    }

    if (newerRequestRef.current) {
      newerRequestRef.current = false;
      virtualizer.scrollToIndex(messages.length - 1, { align: 'end' });
      nearBottomRef.current = true;
      previousLastID.current = messages.at(-1)?.id;
      return;
    }

    const lastID = messages.at(-1)?.id;
    if (lastID && previousLastID.current && lastID !== previousLastID.current) {
      if (nearBottomRef.current) {
        virtualizer.scrollToIndex(messages.length - 1, { align: 'end' });
        setUnseenCount(0);
      } else if (messages.at(-1)?.isOutgoing === false) {
        setUnseenCount((count) => count + 1);
      }
    }
    previousLastID.current = lastID;
  }, [chatID, messages.length, messages.at(-1)?.id, oldestID, page, props.viewportMemory, virtualizer]);

  const loadOlder = useCallback(async (manual = false) => {
    if (!page?.hasOlder || loadingOlder || !page.oldestID || !scrollRef.current) return;
    const cursor = page.oldestID;
    if (!manual && requestedCursors.current.has(cursor)) return;
    requestedCursors.current.add(cursor);
    prependRef.current = { scrollTop: scrollRef.current.scrollTop, scrollHeight: scrollRef.current.scrollHeight };
    setLoadingOlder(true);
    setHistoryError('');
    try {
      const olderPage = await api.history(chatID, cursor, 'older');
      onPage.current(olderPage, 'older');
      if (!olderPage.messages.length || olderPage.oldestID === cursor) requestedCursors.current.add(olderPage.oldestID ?? cursor);
    } catch (error) {
      prependRef.current = null;
      requestedCursors.current.delete(cursor);
      setHistoryErrorDirection('older');
      setHistoryError(error instanceof Error ? error.message : 'Не удалось загрузить историю.');
    } finally {
      setLoadingOlder(false);
    }
  }, [chatID, loadingOlder, page]);

  const loadNewer = useCallback(async (manual = false) => {
    if (!page?.hasNewer || loadingOlder || !page.newestID || (!manual && !nearBottomRef.current)) return;
    const cursor = page.newestID;
    if (requestedCursors.current.has(`newer:${cursor}`)) return;
    requestedCursors.current.add(`newer:${cursor}`);
    newerRequestRef.current = true;
    setLoadingOlder(true);
    setHistoryError('');
    try {
      const newerPage = await api.history(chatID, cursor, 'newer');
      onPage.current(newerPage, 'newer');
      if (!newerPage.messages.length || newerPage.newestID === cursor) requestedCursors.current.add(`newer:${newerPage.newestID ?? cursor}`);
    } catch (error) {
      newerRequestRef.current = false;
      requestedCursors.current.delete(`newer:${cursor}`);
      setHistoryErrorDirection('newer');
      setHistoryError(error instanceof Error ? error.message : 'Не удалось загрузить новые сообщения.');
    } finally {
      setLoadingOlder(false);
    }
  }, [chatID, loadingOlder, page]);

  const handleScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    const nearBottom = isNearBottom(element.scrollHeight, element.scrollTop, element.clientHeight);
    nearBottomRef.current = nearBottom;
    rememberViewport(props.viewportMemory, chatID, element.scrollTop);
    if (nearBottom) setUnseenCount(0);
    if (element.scrollTop < 90 && page?.hasOlder && !loadingOlder) void loadOlder();
    if (nearBottom && page?.hasNewer && !loadingOlder) void loadNewer();
  };

  /**
   * Opening a quoted message.
   *
   * When the target is in the loaded window the timeline simply scrolls to it.
   * When it is older than the window, the server sends its neighbourhood as a
   * page of its own and it is shown beside the timeline — the live history
   * window, its cursors and its scroll position are left completely alone.
   */
  const openQuoted = async (messageID?: string) => {
    if (!messageID) return;
    const index = messages.findIndex((message) => message.id === messageID);
    if (index >= 0) {
      virtualizer.scrollToIndex(index, { align: 'center' });
      const highlight = (add: boolean) => {
        const node = document.querySelector(`[data-message-id="${CSS.escape(messageID)}"]`);
        node?.classList.toggle('message-highlight', add);
      };
      window.setTimeout(() => highlight(true), 250);
      window.setTimeout(() => highlight(false), 1_600);
      return;
    }
    try {
      const context = await api.messageContext(chatID, messageID);
      setQuotedContext({ target: messageID, page: context });
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : 'Не удалось загрузить сообщение.');
    }
  };

  const loadCapabilities = useCallback(async (message: Message) => {
    if (capabilities[message.id] || message.isOptimistic) return;
    try {
      const answered = await api.messageActions(chatID, message.id);
      setCapabilities((current) => ({
        ...current,
        [message.id]: {
          canBeEdited: answered.canBeEdited === true,
          canBeDeletedForSelf: answered.canBeDeletedForSelf === true,
          canBeDeletedForAll: answered.canBeDeletedForAll === true,
        },
      }));
    } catch { /* The menu then shows the actions as still being checked. */ }
  }, [capabilities, chatID]);

  const loadReactions = useCallback(async (message: Message) => {
    if (availableReactions.length > 0 || message.isOptimistic) return;
    try {
      const answer = await api.availableReactions(chatID, message.id);
      setAvailableReactions(answer.emojis);
    } catch { /* Without an answer the picker says so instead of guessing. */ }
  }, [availableReactions.length, chatID]);

  const handleSend = async (text: string, replyTo?: string) => {
    setComposerError('');
    try {
      await props.onSend(text, replyTo);
      setReply(undefined);
    } catch (error) {
      setComposerError(error instanceof Error ? error.message : 'Не удалось отправить сообщение.');
      throw error;
    }
  };

  const handleSendMedia = async (file: File, caption: string, replyTo?: string) => {
    setComposerError('');
    try {
      await props.onSendMedia(file, caption, replyTo);
      setReply(undefined);
    } catch (error) {
      setComposerError(error instanceof Error ? error.message : 'Не удалось отправить файл.');
      throw error;
    }
  };

  const submitEdit = async (message: Message, text: string) => {
    setComposerError('');
    try {
      await api.editMessage(chatID, message.id, text);
      setEditing(undefined);
    } catch (error) {
      setComposerError(error instanceof Error ? error.message : 'Telegram не принял изменение.');
    }
  };

  const confirmDelete = async (message: Message) => {
    const caps = capabilities[message.id];
    if (!caps || (!caps.canBeDeletedForSelf && !caps.canBeDeletedForAll)) return;
    const forAll = caps.canBeDeletedForAll
      && window.confirm('Удалить сообщение у всех участников?\n\nОтмена оставит выбор «удалить только у меня».');
    if (!forAll && !caps.canBeDeletedForSelf) {
      if (!window.confirm('Удалить сообщение у всех?')) return;
    } else if (!forAll && !window.confirm('Удалить сообщение только у себя?')) {
      return;
    }
    try {
      await api.deleteMessage(chatID, message.id, forAll || !caps.canBeDeletedForSelf);
    } catch (error) {
      setComposerError(error instanceof Error ? error.message : 'Telegram не принял удаление.');
    }
  };

  return (
    <section className="chat-workspace">
      <ConversationHeader
        chat={chat}
        catalog={props.catalog}
        details={props.details}
        typing={props.typing}
        actions={props.chatActions}
      />

      <div className="timeline-shell">
        <div className="timeline-scroll" ref={scrollRef} onScroll={handleScroll}>
          {page?.hasOlder ? (
            <div className="history-start">
              <button onClick={() => void loadOlder(true)} disabled={loadingOlder}>
                {loadingOlder ? <LoaderCircle size={15} className="spin" /> : <ArrowUp size={15} />}
                {loadingOlder ? 'Загружаю историю…' : 'Загрузить более ранние'}
              </button>
            </div>
          ) : messages.length > 0 ? (
            // The beginning of the history belongs at the beginning of it,
            // which is the top of the scroller — not under the last message.
            <div className="history-end">Начало доступной истории</div>
          ) : null}
          {!messages.length ? (
            <div className="timeline-empty">
              <div className="empty-icon"><CornerUpLeft size={19} /></div>
              <strong>{page ? 'История сообщений пуста' : 'Загружаем сообщения'}</strong>
              <p>{page ? 'В этом диалоге пока нет доступной истории.' : 'Получаем последнюю страницу из Telegram.'}</p>
            </div>
          ) : (
            <div className="virtual-spacer" style={{ height: `${virtualizer.getTotalSize()}px` }}>
              {virtualRows.map((row) => {
                const message = messages[row.index];
                const previous = row.index > 0 ? messages[row.index - 1] : undefined;
                return (
                  <div
                    key={row.key}
                    data-index={row.index}
                    ref={virtualizer.measureElement}
                    className="virtual-message"
                    style={{ transform: `translateY(${row.start}px)` }}
                  >
                    <MessageRow
                      message={message}
                      previous={previous}
                      isGroupChat={chat.kind === 'basicGroup' || chat.kind === 'supergroup'}
                      capabilities={capabilities[message.id]}
                      availableReactions={availableReactions}
                      isEditing={editing?.id === message.id}
                      onReply={() => setReply(message)}
                      onOpenQuoted={() => void openQuoted(message.replyToMessageID)}
                      onReaction={(emoji, chosen) => void props.onReaction(message.id, emoji, chosen)}
                      onLoadCapabilities={() => void loadCapabilities(message)}
                      onLoadReactions={() => void loadReactions(message)}
                      onStartEdit={() => setEditing(message)}
                      onCancelEdit={() => setEditing(undefined)}
                      onSubmitEdit={(text) => void submitEdit(message, text)}
                      onDelete={() => void confirmDelete(message)}
                      resolveQuoted={(id) => messages.find((item) => item.id === id)}
                    />
                  </div>
                );
              })}
            </div>
          )}
          {historyError && (
            <button className="history-error" onClick={() => void (historyErrorDirection === 'newer' ? loadNewer(true) : loadOlder(true))}>
              {historyError} · Повторить
            </button>
          )}
          {page?.hasNewer && (
            <div className="history-newer">
              <button onClick={() => void loadNewer(true)} disabled={loadingOlder}>
                {loadingOlder ? 'Загружаю…' : 'Показать более новые'}
              </button>
            </div>
          )}
        </div>
        {unseenCount > 0 && (
          <button className="jump-bottom" onClick={() => { virtualizer.scrollToIndex(messages.length - 1, { align: 'end' }); setUnseenCount(0); }}>
            <ArrowDown size={15} /> Новые сообщения <span>{unseenCount}</span>
          </button>
        )}
        {quotedContext && (
          <QuotedContextPanel
            target={quotedContext.target}
            page={quotedContext.page}
            onClose={() => setQuotedContext(undefined)}
          />
        )}
      </div>

      <MessageComposer
        reply={reply}
        canSend={props.details?.canSendMessages !== false}
        onCancelReply={() => setReply(undefined)}
        onSend={handleSend}
        onSendMedia={handleSendMedia}
      />
      {composerError && <div className="composer-error" role="alert">{composerError}</div>}
    </section>
  );
}

function MessageRow(props: {
  message: Message;
  previous?: Message;
  isGroupChat: boolean;
  capabilities?: MessageCapabilities;
  availableReactions: string[];
  isEditing: boolean;
  onReply: () => void;
  onOpenQuoted: () => void;
  onReaction: (emoji: string, isChosen: boolean) => void;
  onLoadCapabilities: () => void;
  onLoadReactions: () => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSubmitEdit: (text: string) => void;
  onDelete: () => void;
  resolveQuoted: (id: string) => Message | undefined;
}) {
  const { message, previous } = props;
  const menu = useAnchoredMenu();
  const picker = useAnchoredMenu();
  const [editText, setEditText] = useState(message.text);

  if (message.serviceText) {
    return (
      <div className="service-message" data-message-id={message.id}>
        <span>{message.serviceText}</span>
        <time>{formatTime(message.date)}</time>
      </div>
    );
  }

  const failed = message.sendingState.startsWith('failed');
  const sending = message.sendingState === 'sending';
  // A run of messages from the same person keeps one avatar and one name.
  const continues = previous
    && !previous.serviceText
    && previous.isOutgoing === message.isOutgoing
    && previous.senderID === message.senderID
    && Math.abs(secondsOf(message.date) - secondsOf(previous.date)) < 300;
  const quoted = message.replyToMessageID ? props.resolveQuoted(message.replyToMessageID) : undefined;

  const openMenu = (event: React.MouseEvent) => {
    props.onLoadCapabilities();
    menu.openFromEvent(event);
  };

  return (
    <article
      data-message-id={message.id}
      className={`message-row ${message.isOutgoing ? 'outgoing' : ''} ${failed ? 'failed' : ''} ${continues ? 'continues' : ''}`}
      onContextMenu={openMenu}
    >
      {!message.isOutgoing && (
        <span className="message-avatar" aria-hidden={continues}>
          {continues ? '' : initials(message.senderName || 'К')}
        </span>
      )}
      <div className="message-content-wrap">
        {!message.isOutgoing && !continues && props.isGroupChat && (
          <span className="message-sender">{message.senderName || 'Участник'}</span>
        )}
        <div className={`message-bubble ${message.isOutgoing ? 'outgoing' : ''}`}>
          {message.forwardedFrom && (
            <div className="forward-origin"><Forward size={11} /> Переслано от {message.forwardedFrom}</div>
          )}
          {message.replyToMessageID && (
            <button className="quoted-message" onClick={props.onOpenQuoted} title="Показать сообщение">
              <span />
              <small>{quoted?.senderName || (quoted?.isOutgoing ? 'Вы' : 'Ответ на сообщение')}</small>
              <strong>{message.replyQuote || (quoted ? messagePreview(quoted) : 'Показать')}</strong>
            </button>
          )}
          {message.media && <MessageMedia message={message} />}
          {props.isEditing ? (
            <form
              className="message-edit"
              onSubmit={(event) => { event.preventDefault(); if (editText.trim()) props.onSubmitEdit(editText.trim()); }}
            >
              <textarea
                autoFocus
                value={editText}
                rows={2}
                onChange={(event) => setEditText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') props.onCancelEdit();
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    if (editText.trim()) props.onSubmitEdit(editText.trim());
                  }
                }}
                aria-label="Изменить сообщение"
              />
              <div className="message-edit-actions">
                <button type="submit" disabled={!editText.trim()}>Сохранить</button>
                <button type="button" className="ghost" onClick={props.onCancelEdit}>Отмена</button>
              </div>
            </form>
          ) : (
            message.text && <p className="message-text">{message.text}</p>
          )}
          <div className="message-meta">
            {message.editedAt && <span className="edited-mark" title={`Изменено ${formatDateTime(message.editedAt)}`}>изменено</span>}
            <time>{formatTime(message.date)}</time>
            {message.isOutgoing && (
              failed ? <span className="send-failed"><TriangleAlert size={11} /> не отправлено</span>
                : sending ? <LoaderCircle size={11} className="spin" aria-label="Отправляется" />
                : <CheckCheck size={13} className="sent-icon" aria-label="Отправлено" />
            )}
          </div>
        </div>

        {message.reactions.length > 0 && (
          <div className="reaction-list">
            {message.reactions.map((reaction) => (
              <button
                key={reaction.key}
                className={`reaction-chip ${reaction.isChosen ? 'chosen' : ''}`}
                onClick={() => props.onReaction(reaction.key, reaction.isChosen)}
              >
                {reaction.key}<span>{reaction.count}</span>
              </button>
            ))}
          </div>
        )}

        {!message.isOptimistic && (
          <div className="message-tools">
            <button
              type="button"
              aria-label="Реакция"
              title="Реакция"
              onClick={(event) => { props.onLoadReactions(); picker.openBelow(event.currentTarget); }}
            >
              <SmilePlus size={14} />
            </button>
            <button type="button" aria-label="Ответить" title="Ответить" onClick={props.onReply}>
              <CornerUpLeft size={14} />
            </button>
            <button type="button" aria-label="Ещё" title="Ещё" onClick={(event) => { props.onLoadCapabilities(); menu.openBelow(event.currentTarget); }}>
              <MoreHorizontal size={14} />
            </button>
          </div>
        )}
      </div>

      {picker.at && (
        <FloatingPanel at={picker.at} onClose={picker.close}>
          <div className="reaction-picker">
            {props.availableReactions.length === 0 ? (
              <span className="menu-empty">Telegram не предложил реакции для этого чата</span>
            ) : props.availableReactions.slice(0, 16).map((emoji) => {
              const chosen = message.reactions.some((reaction) => reaction.key === emoji && reaction.isChosen);
              return (
                <button
                  key={emoji}
                  className={chosen ? 'chosen' : ''}
                  onClick={() => { props.onReaction(emoji, chosen); picker.close(); }}
                >
                  {emoji}
                </button>
              );
            })}
          </div>
        </FloatingPanel>
      )}

      {menu.at && (
        <FloatingPanel at={menu.at} onClose={menu.close}>
          <div className="menu-panel">
            <MenuItem label="Ответить" icon={<CornerUpLeft size={13} />} onClick={() => { props.onReply(); menu.close(); }} />
            {message.text && (
              <MenuItem
                label="Скопировать текст"
                icon={<Copy size={13} />}
                onClick={() => { void navigator.clipboard?.writeText(message.text); menu.close(); }}
              />
            )}
            <MenuItem
              label="Скопировать время"
              icon={<Copy size={13} />}
              onClick={() => { void navigator.clipboard?.writeText(formatDateTime(message.date)); menu.close(); }}
            />
            <MenuSeparator />
            {props.capabilities ? (
              <>
                {props.capabilities.canBeEdited && !message.media && message.text && (
                  <MenuItem label="Изменить" icon={<Pencil size={13} />} onClick={() => { props.onStartEdit(); menu.close(); }} />
                )}
                {(props.capabilities.canBeDeletedForSelf || props.capabilities.canBeDeletedForAll) && (
                  <MenuItem label="Удалить" icon={<Trash2 size={13} />} danger onClick={() => { props.onDelete(); menu.close(); }} />
                )}
                {!props.capabilities.canBeEdited
                  && !props.capabilities.canBeDeletedForSelf
                  && !props.capabilities.canBeDeletedForAll && (
                  <div className="menu-empty">Telegram не разрешает изменять или удалять это сообщение</div>
                )}
              </>
            ) : (
              <MenuHeading>Проверяем действия…</MenuHeading>
            )}
          </div>
        </FloatingPanel>
      )}
    </article>
  );
}

/**
 * The neighbourhood of an old quoted message, as its own small reader.
 *
 * Deliberately not merged into the timeline: the live window keeps its
 * cursors, its anchor and its scroll position exactly as they were.
 */
function QuotedContextPanel({ target, page, onClose }: { target: string; page: MessagePage; onClose: () => void }) {
  return (
    <aside className="quoted-context" role="dialog" aria-label="Сообщение из истории">
      <header>
        <strong>Сообщение из истории</strong>
        <button type="button" onClick={onClose} aria-label="Закрыть"><X size={15} /></button>
      </header>
      <div className="quoted-context-body">
        {page.messages.map((message) => (
          <div key={message.id} className={`quoted-context-row ${message.id === target ? 'target' : ''}`}>
            <span className="quoted-context-sender">{message.senderName || (message.isOutgoing ? 'Вы' : 'Собеседник')}</span>
            <p>{messagePreview(message)}</p>
            <time>{formatDateTime(message.date)}</time>
          </div>
        ))}
      </div>
    </aside>
  );
}

function MessageMedia({ message }: { message: Message }) {
  const media = message.media;
  if (!media?.fileID) return <div className="media-placeholder">{media?.name || 'Вложение'}</div>;
  const url = api.mediaURL(media.fileID);
  if (media.kind === 'photo') {
    return (
      <a className="photo-frame" href={url} target="_blank" rel="noreferrer"
        style={{ aspectRatio: media.width && media.height ? `${media.width}/${media.height}` : '4/3' }}>
        <img src={url} alt="Фото из переписки" loading="lazy" />
      </a>
    );
  }
  if (media.kind === 'video' || media.kind === 'videoNote') {
    return <video className="message-video" src={url} controls preload="none"
      style={{ aspectRatio: media.width && media.height ? `${media.width}/${media.height}` : '16/9' }} />;
  }
  if (media.kind === 'voice') return <audio className="message-audio" src={url} controls preload="none" />;
  return (
    <a className="document-attachment" href={url} target="_blank" rel="noreferrer" download={media.name || 'attachment'}>
      <span className="document-icon">↧</span>
      <span><strong>{media.name || 'Файл'}</strong><small>{media.mimeType || 'Вложение'}</small></span>
    </a>
  );
}

function secondsOf(value: DateValue): number {
  return typeof value === 'number' ? value : Math.floor(new Date(value).valueOf() / 1000);
}

function MessageComposer({ reply, canSend, onCancelReply, onSend, onSendMedia }: {
  reply?: Message;
  canSend: boolean;
  onCancelReply: () => void;
  onSend: (text: string, replyTo?: string) => Promise<void>;
  onSendMedia: (file: File, caption: string, replyTo?: string) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const canSubmit = text.trim().length > 0 && canSend;

  const submit = async () => {
    if (!canSubmit) return;
    const value = text;
    // Cleared straight away: the bubble is already on screen optimistically,
    // so leaving the text in the box would read as a failed send.
    setText('');
    if (textarea.current) textarea.current.style.height = 'auto';
    try {
      await onSend(value, reply?.id);
    } catch {
      setText(value);
    }
  };

  const sendFile = async (file?: File) => {
    if (!file) return;
    if (file.size > 64 * 1024 * 1024) {
      window.alert('Размер файла не должен превышать 64 МБ.');
      if (fileInput.current) fileInput.current.value = '';
      return;
    }
    setBusy(true);
    try {
      await onSendMedia(file, text, reply?.id);
      setText('');
      onCancelReply();
      if (textarea.current) textarea.current.style.height = 'auto';
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  if (!canSend) {
    return <div className="composer-wrap"><div className="composer-disabled">В этом чате нельзя писать сообщения.</div></div>;
  }

  return (
    <div className="composer-wrap">
      {reply && (
        <div className="reply-composer">
          <CornerUpLeft size={14} />
          <span>
            <small>Ответ</small>
            <strong>{reply.senderName || (reply.isOutgoing ? 'Вы' : 'Собеседник')}: {messagePreview(reply)}</strong>
          </span>
          <button onClick={onCancelReply} aria-label="Отменить ответ"><X size={14} /></button>
        </div>
      )}
      <div className="composer">
        <input ref={fileInput} type="file" hidden onChange={(event) => void sendFile(event.target.files?.[0])} />
        <button className="composer-action attach-button" onClick={() => fileInput.current?.click()} title="Прикрепить фото или файл" disabled={busy}>
          <span>+</span>
        </button>
        <textarea
          ref={textarea}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (textarea.current) {
              textarea.current.style.height = 'auto';
              textarea.current.style.height = `${Math.min(textarea.current.scrollHeight, 132)}px`;
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
          placeholder="Сообщение…"
          rows={1}
          aria-label="Сообщение"
        />
        <span className="composer-hint">⇧ Enter — новая строка</span>
        <button className="send-button" onClick={() => void submit()} disabled={!canSubmit} aria-label="Отправить сообщение">
          {busy ? <LoaderCircle size={17} className="spin" /> : <Send size={16} />}
        </button>
      </div>
    </div>
  );
}

