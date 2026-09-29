'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import dynamic from 'next/dynamic';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { EmojiStyle, Theme, type EmojiClickData } from 'emoji-picker-react';
import {
  ArrowDown, ArrowUp, CalendarClock, CheckCheck, CheckSquare, Clock3, Copy, CornerUpLeft, Download, Forward, LoaderCircle,
  Mic, MoreHorizontal, Pencil, Pin, Send, Share2, Smile, SmilePlus, Trash2, TriangleAlert, Video, X,
} from 'lucide-react';
import { ChatAvatar } from './ChatAvatar';
import { ConversationHeader } from './ConversationHeader';
import { MediaRecorderDialog } from './MediaRecorderDialog';
import { MeetingInviteDialog } from './MeetingInviteDialog';
import { FloatingPanel, MenuHeading, MenuItem, MenuSeparator, useAnchoredMenu } from './ui/Menu';
import type { ChatActions } from './ChatMenu';
import { api } from '@/lib/api';
import { formatDateTime, formatTime, initials, messagePreview } from '@/lib/crm';
import { isNearBottom, offsetAfterPrepend, rememberViewport, viewportFor } from '@/lib/timeline-behavior';
import type { Chat, ChatDetails, CRMCatalog, DateValue, Message, MessagePage } from '@/lib/types';

const EmojiPicker = dynamic(() => import('emoji-picker-react'), { ssr: false });

type Props = {
  chat: Chat;
  chatChoices?: Chat[];
  catalog: CRMCatalog;
  details?: ChatDetails;
  typing?: string;
  chatActions: ChatActions;
  page?: MessagePage;
  initialTargetMessageID?: string;
  onEnsureOpen: (chatID: string) => void;
  onPage: (page: MessagePage, direction: 'replace' | 'older' | 'newer') => void;
  onSend: (text: string, replyTo?: string, scheduledFor?: string) => Promise<void>;
  onRetry: (messageID: string) => Promise<void>;
  onSendToChat?: (chatID: string, text: string, replyTo?: string, scheduledFor?: string) => Promise<void>;
  onSendMedia: (file: File, caption: string, replyTo?: string) => Promise<void>;
  onReaction: (messageID: string, emoji: string, isChosen: boolean) => Promise<void>;
  primaryMeetURL?: string;
  onSaveMeetingLink?: (url: string) => Promise<void>;
  viewportMemory: Map<string, number>;
  settleScrollAfterOpen?: boolean;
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
  const quickOpenUserInteracted = useRef(false);
  const didInitializeScroll = useRef(false);
  const nearBottomRef = useRef(true);
  const previousLastID = useRef<string | undefined>(undefined);
  const initialUnreadCount = useRef(Math.max(0, chat.unreadCount));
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
  const [selectedIDs, setSelectedIDs] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<{ url: string; name: string }>();
  const [forwarding, setForwarding] = useState(false);
  const [destinationChatID, setDestinationChatID] = useState('');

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
    setSelectedIDs(new Set());
    setPreview(undefined);
  }, [chatID]);

  const toggleSelected = useCallback((messageID: string) => {
    setSelectedIDs((current) => {
      const next = new Set(current);
      next.has(messageID) ? next.delete(messageID) : next.add(messageID);
      return next;
    });
  }, []);

  const copySelected = useCallback(async () => {
    const text = messages.filter((message) => selectedIDs.has(message.id)).map((message) => {
      const body = message.text || message.media?.name || '';
      if (!body) return '';
      const sender = message.senderName || (message.isOutgoing ? 'Вы' : chat.title);
      return `${sender} · ${formatDateTime(message.date)}\n${body}`;
    }).filter(Boolean).join('\n\n');
    if (!text) return;
    try { await navigator.clipboard.writeText(text); setComposerError('Скопировано в буфер обмена.'); }
    catch { setComposerError('Браузер не дал доступ к буферу обмена.'); }
  }, [chat.title, messages, selectedIDs]);

  const forwardSelected = useCallback(async () => {
    if (!destinationChatID || selectedIDs.size === 0) return;
    try {
      await api.forwardMessages(chatID, destinationChatID, [...selectedIDs]);
      setComposerError('Сообщения пересланы.');
      setSelectedIDs(new Set());
      setForwarding(false);
      setDestinationChatID('');
    } catch (error) { setComposerError(error instanceof Error ? error.message : 'Telegram не принял пересылку.'); }
  }, [chatID, destinationChatID, selectedIDs]);

  useLayoutEffect(() => {
    if (!messages.length || !scrollRef.current) return;
    const element = scrollRef.current;
    if (!didInitializeScroll.current) {
      // Every normal chat opening starts at the newest loaded message.
      // Do not restore the previous viewport from another visit.
      if (viewportFor(props.viewportMemory, chatID) !== undefined) {
        props.viewportMemory.delete(chatID);
      }
      virtualizer.scrollToIndex(messages.length - 1, { align: 'end' });
      nearBottomRef.current = true;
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
      const latestMessage = messages.at(-1);
      if (nearBottomRef.current || latestMessage?.isOutgoing) {
        virtualizer.scrollToIndex(messages.length - 1, { align: 'end' });
        setUnseenCount(0);
      } else if (latestMessage?.isOutgoing === false) {
        setUnseenCount((count) => count + 1);
      }
    }
    previousLastID.current = lastID;
  }, [chatID, messages.length, messages.at(-1)?.id, oldestID, page, props.viewportMemory, virtualizer]);

  // Keep quick chat at the latest message while virtual rows
  // are being measured. Stop as soon as the user interacts.
  useEffect(() => {
    if (!props.settleScrollAfterOpen || !messages.length) return;

    const element = scrollRef.current;
    if (!element) return;

    let frame = 0;
    let innerFrame = 0;
    let stopped = false;

    const pinToBottom = () => {
      if (stopped || quickOpenUserInteracted.current) return;

      virtualizer.scrollToIndex(messages.length - 1, {
        align: 'end',
      });

      cancelAnimationFrame(innerFrame);
      innerFrame = requestAnimationFrame(() => {
        if (stopped || quickOpenUserInteracted.current) return;

        element.scrollTop = Math.max(
          0,
          element.scrollHeight - element.clientHeight
        );

        nearBottomRef.current = true;
      });
    };

    const schedulePin = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(pinToBottom);
    };

    const observer = new ResizeObserver(schedulePin);

    observer.observe(element);

    const spacer = element.querySelector('.virtual-spacer');
    if (spacer) observer.observe(spacer);

    schedulePin();

    return () => {
      stopped = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(innerFrame);
    };
  }, [
    props.settleScrollAfterOpen,
    messages.length,
    messages.at(-1)?.id,
    virtualizer,
  ]);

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

  useEffect(() => {
    if (!props.initialTargetMessageID || !page) return;
    void openQuoted(props.initialTargetMessageID);
  // This target is an opening instruction, not a subscription to every history update.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.initialTargetMessageID, chatID, Boolean(page)]);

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

  const handleSend = async (text: string, replyTo?: string, scheduledFor?: string) => {
    setComposerError('');
    try {
      await props.onSend(text, replyTo, scheduledFor);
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

  const pinMessage = async (message: Message) => {
    try { await api.pinMessage(chatID, message.id); setComposerError('Сообщение закреплено.'); }
    catch (error) { setComposerError(error instanceof Error ? error.message : 'Telegram не принял закрепление.'); }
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
        <div
          className="timeline-scroll"
          ref={scrollRef}
          onScroll={handleScroll}
          onWheel={() => { quickOpenUserInteracted.current = true; }}
          onTouchStart={() => { quickOpenUserInteracted.current = true; }}
          onPointerDown={() => { quickOpenUserInteracted.current = true; }}
        >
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
                const unreadBoundary = initialUnreadCount.current > 0
                  ? Math.max(0, messages.length - initialUnreadCount.current)
                  : -1;
                return (
                  <div
                    key={row.key}
                    data-index={row.index}
                    ref={virtualizer.measureElement}
                    className="virtual-message"
                    style={{ transform: `translateY(${row.start}px)` }}
                  >
                    {row.index === unreadBoundary && <div className="unread-separator" role="separator"><span>Новые сообщения</span></div>}
                    <MessageRow
                      message={message}
                      previous={previous}
                      chatAvatarID={chat.id}
                      chatAvatarTitle={chat.title}
                      chatAvatarFileID={chat.avatarFileID}
                      isGroupChat={chat.kind === 'basicGroup' || chat.kind === 'supergroup'}
                      capabilities={capabilities[message.id]}
                      availableReactions={availableReactions}
                      isSelected={selectedIDs.has(message.id)}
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
                      onRetry={() => void props.onRetry(message.id)}
                      onPin={() => void pinMessage(message)}
                      onToggleSelect={() => toggleSelected(message.id)}
                      onPreview={(url, name) => setPreview({ url, name })}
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
        {selectedIDs.size > 0 && (
          <div className="message-selection-bar" role="status">
            <CheckSquare size={15} /><span>Выбрано: {selectedIDs.size}</span>
            <button type="button" onClick={() => void copySelected()}><Copy size={14} />Копировать</button>
            <button type="button" onClick={() => setForwarding((current) => !current)}><Forward size={14} />Переслать</button>
            <button type="button" onClick={() => setSelectedIDs(new Set())}>Снять выделение</button>
            {forwarding && <span className="forward-selector"><select value={destinationChatID} onChange={(event) => setDestinationChatID(event.target.value)} aria-label="Диалог для пересылки"><option value="">Выберите диалог</option>{(props.chatChoices ?? []).filter((item) => item.id !== chatID).map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}</select><button type="button" disabled={!destinationChatID} onClick={() => void forwardSelected()}>Отправить</button></span>}
          </div>
        )}
        {messages.length > 0 && (
          <button className="jump-bottom" aria-label="Перейти в конец диалога" title="Перейти в конец диалога" onClick={() => { virtualizer.scrollToIndex(messages.length - 1, { align: 'end' }); setUnseenCount(0); }}>
            <ArrowDown size={15} /> {unseenCount > 0 ? 'Новые сообщения' : 'Вниз'} {unseenCount > 0 && <span>{unseenCount}</span>}
          </button>
        )}
        {quotedContext && (
          <QuotedContextPanel
            target={quotedContext.target}
            page={quotedContext.page}
            onClose={() => setQuotedContext(undefined)}
          />
        )}
        {preview && <MediaPreview url={preview.url} name={preview.name} onClose={() => setPreview(undefined)} />}
      </div>

      <MessageComposer
        chat={chat}
        chatChoices={props.chatChoices ?? []}
        primaryMeetURL={props.primaryMeetURL ?? ''}
        reply={reply}
        canSend={props.details?.canSendMessages !== false}
        onCancelReply={() => setReply(undefined)}
        onSend={handleSend}
        onSendToChat={(targetChatID, text, replyTo, scheduledFor) => (
          props.onSendToChat
            ? props.onSendToChat(targetChatID, text, replyTo, scheduledFor)
            : targetChatID === chatID
              ? props.onSend(text, replyTo, scheduledFor)
              : Promise.reject(new Error('Откройте рабочий список чатов, чтобы отправить приглашение в другой диалог.'))
        )}
        onSendMedia={handleSendMedia}
        onSaveMeetingLink={async (url) => {
          if (props.onSaveMeetingLink) await props.onSaveMeetingLink(url);
          else await api.configureMeetingLink(url);
        }}
      />
      {composerError && <div className="composer-error" role="alert">{composerError}</div>}
    </section>
  );
}

function MessageRow(props: {
  message: Message;
  previous?: Message;
  chatAvatarID: string;
  chatAvatarTitle: string;
  chatAvatarFileID?: string;
  isGroupChat: boolean;
  capabilities?: MessageCapabilities;
  availableReactions: string[];
  isEditing: boolean;
  isSelected: boolean;
  onReply: () => void;
  onOpenQuoted: () => void;
  onReaction: (emoji: string, isChosen: boolean) => void;
  onLoadCapabilities: () => void;
  onLoadReactions: () => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSubmitEdit: (text: string) => void;
  onDelete: () => void;
  onRetry: () => void;
  onPin: () => void;
  onToggleSelect: () => void;
  onPreview: (url: string, name: string) => void;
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
      className={`message-row ${message.isOutgoing ? 'outgoing' : ''} ${failed ? 'failed' : ''} ${continues ? 'continues' : ''} ${props.isSelected ? 'selected' : ''}`}
      onContextMenu={openMenu}
    >
      {!message.isOutgoing && (
        continues ? (
          <span className="message-avatar" aria-hidden />
        ) : (
          <ChatAvatar
            id={message.senderID || props.chatAvatarID}
            title={message.senderName || props.chatAvatarTitle}
            fileID={props.isGroupChat ? undefined : props.chatAvatarFileID}
            className="message-avatar"
          />
        )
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
          {message.media && <MessageMedia message={message} onPreview={props.onPreview} />}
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
            message.text && (
              <div className="message-text message-markdown">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    a: ({ children, href }) => (
                      <a href={href} target="_blank" rel="noreferrer">
                        {children}
                      </a>
                    ),
                  }}
                >
                  {message.text}
                </ReactMarkdown>
              </div>
            )
          )}
          <div className="message-meta">
            {message.editedAt && <span className="edited-mark" title={`Изменено ${formatDateTime(message.editedAt)}`}>изменено</span>}
            <time>{formatTime(message.date)}</time>
            {message.isOutgoing && (
              failed ? <>
                <span className="send-failed"><TriangleAlert size={11} /> не отправлено</span>
                <button type="button" className="send-retry" onClick={props.onRetry}>Повторить</button>
              </>
                : sending ? <LoaderCircle size={11} className="spin" aria-label="Отправляется" />
                : <CheckCheck size={13} className="sent-icon" aria-label="Отправлено" />
            )}
          </div>
        </div>

        {message.reactions.length > 0 && (
          <div className="reaction-list">
            {message.reactions.map((reaction, index) => (
              <button
                key={`${reaction.key}-${index}`}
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
            ) : props.availableReactions.slice(0, 16).map((emoji, index) => {
              const chosen = message.reactions.some((reaction) => reaction.key === emoji && reaction.isChosen);
              return (
                <button
                  key={`${emoji}-${index}`}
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
            <MenuItem label="Закрепить" icon={<Pin size={13} />} onClick={() => { props.onPin(); menu.close(); }} />
            <MenuItem label="Переслать" icon={<Forward size={13} />} onClick={() => { props.onToggleSelect(); menu.close(); }} hint="Выберите сообщение, затем укажите диалог для пересылки." />
            <MenuItem label={props.isSelected ? 'Снять выделение' : 'Выделить'} icon={<CheckSquare size={13} />} onClick={() => { props.onToggleSelect(); menu.close(); }} />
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

function MessageMedia({ message, onPreview }: { message: Message; onPreview: (url: string, name: string) => void }) {
  const media = message.media;
  if (!media?.fileID) return <div className="media-placeholder">{media?.name || 'Вложение'}</div>;
  const url = api.mediaURL(media.fileID);
  if (media.kind === 'photo') {
    return (
      <button
        type="button"
        className="photo-frame"
        onClick={() => onPreview(url, media.name || 'Фото')}
        onContextMenu={(event) => event.stopPropagation()}
        style={{ aspectRatio: media.width && media.height ? `${media.width}/${media.height}` : '4/3' }}
      >
        <img src={url} alt="Фото из переписки" loading="lazy" />
      </button>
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

function imageMimeFromName(name: string, declared: string): string {
  if (declared.startsWith('image/')) return declared;

  const extension = name.split('.').pop()?.toLowerCase();

  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'gif') return 'image/gif';
  if (extension === 'heic') return 'image/heic';

  return 'image/jpeg';
}

function imageExtension(mime: string): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/gif') return 'gif';
  if (mime === 'image/heic') return 'heic';
  return 'jpg';
}

function imageDownloadName(name: string, mime: string): string {
  const clean = name.trim() || 'telegram-photo';
  const currentExtension = clean.split('.').pop()?.toLowerCase();

  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic'].includes(currentExtension ?? '')) {
    return clean;
  }

  return `${clean}.${imageExtension(mime)}`;
}

async function fetchImageBlob(url: string, name: string): Promise<Blob> {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Не удалось загрузить изображение (${response.status}).`);
  }

  const raw = await response.blob();
  const mime = imageMimeFromName(name, raw.type);

  if (raw.type === mime) return raw;

  return new Blob([await raw.arrayBuffer()], { type: mime });
}

async function clipboardImageBlob(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;

  try {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;

    const context = canvas.getContext('2d');

    if (!context) {
      bitmap.close();
      return blob;
    }

    context.drawImage(bitmap, 0, 0);
    bitmap.close();

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (value) => value ? resolve(value) : reject(new Error('Не удалось подготовить изображение для буфера обмена.')),
        'image/png',
      );
    });
  } catch {
    return blob;
  }
}

function MediaPreview({ url, name, onClose }: { url: string; name: string; onClose: () => void }) {
  const save = async () => {
    try {
      const blob = await fetchImageBlob(url, name);
      const objectURL = URL.createObjectURL(blob);
      const link = document.createElement('a');

      link.href = objectURL;
      link.download = imageDownloadName(name, blob.type);
      document.body.appendChild(link);
      link.click();
      link.remove();

      window.setTimeout(() => URL.revokeObjectURL(objectURL), 1000);
    } catch (error) {
      console.error('Image save failed:', error);
    }
  };

  const copy = async () => {
    try {
      const blob = await fetchImageBlob(url, name);
      const clipboardBlob = await clipboardImageBlob(blob);

      await navigator.clipboard.write([
        new ClipboardItem({
          [clipboardBlob.type]: clipboardBlob,
        }),
      ]);
    } catch (error) {
      console.error('Image copy failed:', error);
    }
  };

  const share = async () => {
    try {
      if (navigator.share) {
        await navigator.share({ title: name, url });
      } else {
        await navigator.clipboard.writeText(url);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('Image share failed:', error);
    }
  };

  return (
    <div
      className="media-preview-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={name}
      onClick={onClose}
    >
      <div className="media-preview" onClick={(event) => event.stopPropagation()}>
        <div className="media-preview-actions">
          <strong>{name}</strong>
          <span>
            <button type="button" onClick={() => void copy()}>
              <Copy size={15} />
              Копировать
            </button>

            <button type="button" onClick={() => void save()}>
              <Download size={15} />
              Сохранить
            </button>

            <button type="button" onClick={() => void share()}>
              <Share2 size={15} />
              Поделиться
            </button>

            <button type="button" aria-label="Закрыть" onClick={onClose}>
              <X size={17} />
            </button>
          </span>
        </div>

        <img
          src={url}
          alt={name}
          onContextMenu={(event) => event.stopPropagation()}
        />
      </div>
    </div>
  );
}

function secondsOf(value: DateValue): number {
  return typeof value === 'number' ? value : Math.floor(new Date(value).valueOf() / 1000);
}

function MessageComposer({ chat, chatChoices, primaryMeetURL, reply, canSend, onCancelReply, onSend, onSendToChat, onSendMedia, onSaveMeetingLink }: {
  chat: Chat;
  chatChoices: Chat[];
  primaryMeetURL: string;
  reply?: Message;
  canSend: boolean;
  onCancelReply: () => void;
  onSend: (text: string, replyTo?: string, scheduledFor?: string) => Promise<void>;
  onSendToChat: (chatID: string, text: string, replyTo?: string, scheduledFor?: string) => Promise<void>;
  onSendMedia: (file: File, caption: string, replyTo?: string) => Promise<void>;
  onSaveMeetingLink: (url: string) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [meetingOpen, setMeetingOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduledFor, setScheduledFor] = useState('');
  const [scheduleError, setScheduleError] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiTheme, setEmojiTheme] = useState<Theme>(Theme.DARK);
  const [recorderKind, setRecorderKind] = useState<'audio' | 'video'>();
  const fileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const canSubmit = text.trim().length > 0 && canSend;

  useEffect(() => {
    const root = document.documentElement;
    const syncTheme = () => setEmojiTheme(root.dataset.theme === 'light' ? Theme.LIGHT : Theme.DARK);
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  const insertEmoji = (emoji: string) => {
    const input = textarea.current;
    const start = input?.selectionStart ?? text.length;
    const end = input?.selectionEnd ?? start;
    const next = `${text.slice(0, start)}${emoji}${text.slice(end)}`;
    setText(next);
    setEmojiOpen(false);
    window.requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  };

  const submit = async (scheduledISO?: string) => {
    if (!canSubmit) return;
    const value = text;
    // Cleared straight away: the bubble is already on screen optimistically,
    // so leaving the text in the box would read as a failed send.
    setText('');
    if (textarea.current) textarea.current.style.height = 'auto';
    setBusy(true);
    try {
      await onSend(value, reply?.id, scheduledISO);
      setScheduledFor('');
      setScheduleOpen(false);
    } catch {
      setText(value);
    } finally {
      setBusy(false);
    }
  };

  const scheduleText = () => {
    const date = new Date(scheduledFor);
    if (!scheduledFor || Number.isNaN(date.valueOf()) || date <= new Date()) {
      setScheduleError('Выберите будущее время отправки.');
      return;
    }
    setScheduleError('');
    void submit(date.toISOString());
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
    } catch {
      // The timeline owns the visible error. Keeping the draft lets the user
      // retry after correcting the file or connection.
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
        <button className="composer-action meeting-composer-button" onClick={() => setMeetingOpen(true)} title="Пригласить на встречу" disabled={busy} aria-label="Пригласить на встречу">
          <CalendarClock size={16} />
        </button>
        <button className="composer-action" onClick={() => setScheduleOpen((current) => !current)} title="Отправить позже" disabled={busy} aria-label="Отправить позже">
          <Clock3 size={16} />
        </button>
        <button className="composer-action" onClick={() => setEmojiOpen((current) => !current)} title="Эмодзи" disabled={busy} aria-label="Выбрать эмодзи"><Smile size={16} /></button>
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
        {!text.trim() && <button className="composer-action" onClick={() => setRecorderKind('audio')} title="Записать голосовое" disabled={busy} aria-label="Записать голосовое"><Mic size={16} /></button>}
        {!text.trim() && <button className="composer-action" onClick={() => setRecorderKind('video')} title="Записать видео" disabled={busy} aria-label="Записать видео"><Video size={16} /></button>}
        <button className="send-button" onClick={() => void submit()} disabled={!canSubmit} aria-label="Отправить сообщение">
          {busy ? <LoaderCircle size={17} className="spin" /> : <Send size={16} />}
        </button>
      </div>
      {emojiOpen && (
        <div className="composer-emoji-picker" role="dialog" aria-label="Эмодзи">
          <EmojiPicker
            theme={emojiTheme}
            emojiStyle={EmojiStyle.NATIVE}
            width="100%"
            height={360}
            lazyLoadEmojis
            searchPlaceHolder="Найти эмодзи"
            previewConfig={{ showPreview: false }}
            onEmojiClick={(data: EmojiClickData) => insertEmoji(data.emoji)}
          />
        </div>
      )}
      {scheduleOpen && (
        <div className="composer-schedule" role="dialog" aria-label="Отложенное сообщение">
          <Clock3 size={14} />
          <input type="datetime-local" value={scheduledFor} onChange={(event) => setScheduledFor(event.target.value)} />
          <button type="button" onClick={scheduleText} disabled={!canSubmit || busy}>Отправить по времени</button>
          <button type="button" className="composer-schedule-close" onClick={() => { setScheduleOpen(false); setScheduleError(''); }} aria-label="Закрыть"><X size={14} /></button>
          {scheduleError && <span role="status">{scheduleError}</span>}
        </div>
      )}
      {meetingOpen && (
        <MeetingInviteDialog
          initialChat={chat}
          chatChoices={chatChoices}
          primaryMeetURL={primaryMeetURL}
          onClose={() => setMeetingOpen(false)}
          onSend={(targetChatID, inviteText, scheduledFor) => onSendToChat(targetChatID, inviteText, undefined, scheduledFor)}
          onSaveLink={onSaveMeetingLink}
        />
      )}
      {recorderKind && (
        <MediaRecorderDialog
          kind={recorderKind}
          onClose={() => setRecorderKind(undefined)}
          onSend={(file) => onSendMedia(file, '', reply?.id)}
        />
      )}
    </div>
  );
}
