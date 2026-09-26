'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive, Clock3, CircleHelp, Crosshair, Inbox, LoaderCircle, MessagesSquare,
} from 'lucide-react';
import { AuthScreen } from './AuthScreen';
import { CRMInspector } from './CRMInspector';
import { FocusDashboard } from './FocusDashboard';
import { MessageTimeline } from './MessageTimeline';
import { WorkspaceSidebar, type CatalogActions } from './WorkspaceSidebar';
import type { ChatActions } from './ChatMenu';
import { api, subscribeToEvents } from '@/lib/api';
import { mergeMessagePage, removeMessages, upsertLiveMessage } from '@/lib/history';
import { EMPTY_CATALOG, optimisticMessage, upsertChat } from '@/lib/crm';
import type {
  Authorization, Chat, ChatContext, ChatDetails, CRMCatalog, CRMTask,
  FocusData, MessagePage, ServerEvent,
} from '@/lib/types';

export function MorganCRMWorkspace() {
  const [authorization, setAuthorization] = useState<Authorization>();
  const [catalog, setCatalog] = useState<CRMCatalog>(EMPTY_CATALOG);
  const [chats, setChats] = useState<Chat[]>([]);
  const [chatsLoading, setChatsLoading] = useState(false);
  const [messages, setMessages] = useState<Record<string, MessagePage>>({});
  const [contexts, setContexts] = useState<Record<string, ChatContext>>({});
  const [details, setDetails] = useState<Record<string, ChatDetails>>({});
  const [typing, setTyping] = useState<Record<string, string>>({});
  const [focus, setFocus] = useState<FocusData>();
  const [activeChatID, setActiveChatID] = useState<string>();
  const [lane, setLane] = useState('all');
  const [search, setSearch] = useState('');
  const [serverError, setServerError] = useState('');

  const viewportMemory = useRef(new Map<string, number>());
  const openRequests = useRef(new Map<string, Promise<void>>());
  const focusRefreshTimer = useRef<number | undefined>(undefined);
  const typingTimers = useRef(new Map<string, number>());
  /** Bubbles waiting for the server, so an echo never draws a second copy. */
  const pending = useRef(new Map<string, { id: string; text: string }[]>());
  const eventRef = useRef<(event: ServerEvent) => void>(() => undefined);
  const laneRef = useRef(lane);
  const searchRef = useRef(search);
  laneRef.current = lane;
  searchRef.current = search;

  const isReady = authorization?.state === 'ready';

  const reloadChats = useCallback(async (nextLane: string, query: string) => {
    setChatsLoading(true);
    try {
      const [nextChats, nextCatalog] = await Promise.all([api.chats(nextLane, query), api.catalog()]);
      setChats(nextChats);
      setCatalog(nextCatalog);
      setServerError('');
    } catch (error) {
      setServerError(error instanceof Error ? error.message : 'Не удалось загрузить данные MorganCRM.');
    } finally {
      setChatsLoading(false);
    }
  }, []);

  const reloadFocus = useCallback(() => {
    void api.focus().then(setFocus).catch(() => undefined);
  }, []);

  /** Coalesces the bursts of chat updates TDLib sends while it syncs. */
  const scheduleWorkspaceRefresh = useCallback(() => {
    if (focusRefreshTimer.current !== undefined) return;
    focusRefreshTimer.current = window.setTimeout(() => {
      focusRefreshTimer.current = undefined;
      void reloadChats(laneRef.current, searchRef.current);
      reloadFocus();
    }, 900);
  }, [reloadChats, reloadFocus]);

  useEffect(() => {
    let mounted = true;
    void api.status().then((status) => { if (mounted) setAuthorization(status); }).catch((error) => {
      if (mounted) setServerError(error instanceof Error ? error.message : 'Не удалось связаться с backend.');
    });
    const unsubscribe = subscribeToEvents((event) => eventRef.current(event));
    return () => {
      mounted = false;
      unsubscribe();
      if (focusRefreshTimer.current !== undefined) window.clearTimeout(focusRefreshTimer.current);
      for (const timer of typingTimers.current.values()) window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!authorization) {
      const interval = window.setInterval(() => {
        void api.status().then(setAuthorization).catch(() => undefined);
      }, 1_500);
      return () => window.clearInterval(interval);
    }
    return undefined;
  }, [authorization]);

  useEffect(() => {
    if (isReady) reloadFocus();
  }, [isReady, reloadFocus]);

  useEffect(() => {
    if (!isReady) return undefined;
    const timer = window.setTimeout(() => void reloadChats(lane, search), search ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [isReady, lane, search, reloadChats]);

  eventRef.current = (event) => {
    if (event.type === 'authorization.updated') {
      void api.status().then((status) => {
        setAuthorization(status);
        if (status.state === 'ready') void reloadChats(laneRef.current, searchRef.current);
      }).catch(() => undefined);
      return;
    }
    if (event.type === 'catalog.updated' || event.type === 'crm.updated') {
      scheduleWorkspaceRefresh();
      return;
    }
    if (event.type === 'chat.presence' && event.chatID && event.details) {
      setDetails((current) => ({ ...current, [event.chatID!]: event.details! }));
      return;
    }
    if (event.type === 'chat.typing' && event.chatID) {
      const chatID = event.chatID;
      setTyping((current) => ({ ...current, [chatID]: event.actor ?? 'Собеседник' }));
      window.clearTimeout(typingTimers.current.get(chatID));
      typingTimers.current.set(chatID, window.setTimeout(() => {
        setTyping((current) => { const next = { ...current }; delete next[chatID]; return next; });
      }, 4_000));
      return;
    }
    if (event.type === 'chat.typing.stopped' && event.chatID) {
      const chatID = event.chatID;
      setTyping((current) => { const next = { ...current }; delete next[chatID]; return next; });
      return;
    }
    if (event.chat) {
      const incoming = event.chat;
      setChats((current) => (current.some((chat) => chat.id === incoming.id)
        ? upsertChat(current, incoming)
        // A chat this destination does not hold must not appear in it just
        // because Telegram sent an update about it.
        : current));
      setContexts((current) => {
        const existing = current[incoming.id];
        return existing ? { ...current, [incoming.id]: { ...existing, chat: incoming } } : current;
      });
      if (event.type === 'chat.updated') scheduleWorkspaceRefresh();
    }
    if (event.type === 'message.created' && event.message) {
      const message = event.message;
      dropMatchingPending(message.chatID, message.isOutgoing ? message.text : undefined);
      setMessages((current) => ({ ...current, [message.chatID]: upsertLiveMessage(current[message.chatID], message) }));
      setChats((current) => current.map((chat) => (chat.id === message.chatID
        ? { ...chat, preview: message.text || message.media?.name || chat.preview, lastMessageAt: message.date }
        : chat)));
    } else if ((event.type === 'message.updated' || event.type === 'message.failed') && event.message) {
      const message = event.message;
      setMessages((current) => ({ ...current, [message.chatID]: upsertLiveMessage(current[message.chatID], message) }));
    } else if (event.type === 'message.deleted' && event.chatID && event.messageID) {
      const chatID = event.chatID;
      setMessages((current) => ({
        ...current,
        [chatID]: removeMessages(current[chatID], new Set([event.messageID!])) ?? current[chatID],
      }));
    } else if (event.type === 'unread.updated' && event.chatID && typeof event.unreadCount === 'number') {
      setChats((current) => current.map((chat) => (chat.id === event.chatID ? { ...chat, unreadCount: event.unreadCount! } : chat)));
    }
  };

  const dropMatchingPending = (chatID: string, text?: string) => {
    if (!text) return;
    const queue = pending.current.get(chatID);
    const match = queue?.find((entry) => entry.text === text);
    if (!match || !queue) return;
    pending.current.set(chatID, queue.filter((entry) => entry.id !== match.id));
    setMessages((current) => ({
      ...current,
      [chatID]: removeMessages(current[chatID], new Set([match.id])) ?? current[chatID],
    }));
  };

  const ensureOpen = useCallback((chatID: string) => {
    const existing = openRequests.current.get(chatID);
    if (existing) return existing;
    const promise = api.openChat(chatID).then((page) => {
      setMessages((current) => ({ ...current, [chatID]: mergeMessagePage(current[chatID], page, current[chatID] ? 'older' : 'replace') }));
    }).catch((error) => {
      setServerError(error instanceof Error ? error.message : 'Не удалось открыть диалог.');
    }).finally(() => openRequests.current.delete(chatID));
    openRequests.current.set(chatID, promise);
    return promise;
  }, []);

  const openChat = useCallback((chatID: string) => {
    setActiveChatID(chatID);
    setServerError('');
    void ensureOpen(chatID);
    void api.context(chatID).then((context) => {
      setContexts((current) => ({ ...current, [chatID]: context }));
      setCatalog(context.catalog);
      if (context.details) setDetails((current) => ({ ...current, [chatID]: context.details! }));
    }).catch((error) => {
      setServerError(error instanceof Error ? error.message : 'Не удалось загрузить карточку клиента.');
    });
  }, [ensureOpen]);

  const handlePage = useCallback((chatID: string, page: MessagePage, direction: 'replace' | 'older' | 'newer') => {
    setMessages((current) => ({ ...current, [chatID]: mergeMessagePage(current[chatID], page, direction) }));
  }, []);

  /**
   * Sending.
   *
   * The bubble appears at once and carries a small pending marker; the server
   * answer replaces it in place. Nothing waits for TDLib to draw something,
   * and the echo of our own message cannot become a second copy.
   */
  const handleSend = useCallback(async (chatID: string, text: string, replyTo?: string) => {
    const draft = optimisticMessage(chatID, text, replyTo);
    pending.current.set(chatID, [...(pending.current.get(chatID) ?? []), { id: draft.id, text }]);
    setMessages((current) => ({ ...current, [chatID]: upsertLiveMessage(current[chatID], draft) }));
    const forget = () => {
      pending.current.set(chatID, (pending.current.get(chatID) ?? []).filter((entry) => entry.id !== draft.id));
      setMessages((current) => ({
        ...current,
        [chatID]: removeMessages(current[chatID], new Set([draft.id])) ?? current[chatID],
      }));
    };
    try {
      const message = await api.sendMessage(chatID, text, replyTo);
      forget();
      setMessages((current) => ({ ...current, [chatID]: upsertLiveMessage(current[chatID], message) }));
    } catch (error) {
      forget();
      throw error;
    }
  }, []);

  const handleSendMedia = useCallback(async (chatID: string, file: File, caption: string, replyTo?: string) => {
    const dataBase64 = await fileAsBase64(file);
    const message = await api.sendMedia(chatID, file.name, file.type || 'application/octet-stream', dataBase64, caption, replyTo);
    setMessages((current) => ({ ...current, [chatID]: upsertLiveMessage(current[chatID], message) }));
  }, []);

  const chatActions: ChatActions = useMemo(() => ({
    patch: async (chatID, patch) => {
      const updated = await api.updateCRM(chatID, patch);
      setContexts((current) => ({ ...current, [chatID]: updated }));
      setCatalog(updated.catalog);
      setChats((current) => (current.some((chat) => chat.id === chatID) ? upsertChat(current, updated.chat) : current));
      scheduleWorkspaceRefresh();
    },
    setVisibility: async (chatIDs, visibility) => {
      await api.setVisibility(chatIDs, visibility);
      await reloadChats(laneRef.current, searchRef.current);
      reloadFocus();
      const active = chatIDs.find((id) => id === activeChatID);
      if (active) void api.context(active).then((context) => setContexts((current) => ({ ...current, [active]: context })));
    },
    open: (chatID) => openChat(chatID),
  }), [activeChatID, openChat, reloadChats, reloadFocus, scheduleWorkspaceRefresh]);

  const catalogActions: CatalogActions = useMemo(() => {
    const apply = async (work: Promise<CRMCatalog>) => {
      try {
        setCatalog(await work);
        await reloadChats(laneRef.current, searchRef.current);
        reloadFocus();
      } catch (error) {
        setServerError(error instanceof Error ? error.message : 'Не удалось сохранить изменение каталога.');
      }
    };
    return {
      createFolder: (title, parentID) => apply(api.createFolder({ title, parentID })),
      updateFolder: (folderID, body) => apply(api.updateFolder(folderID, body)),
      deleteFolder: (folderID) => {
        if (laneRef.current === `folder:${folderID}`) setLane('all');
        return apply(api.deleteFolder(folderID));
      },
      createStatus: (title) => apply(api.createStatus({ title })),
      updateStatus: (statusID, body) => apply(api.updateStatus(statusID, body)),
      deleteStatus: (statusID) => {
        if (laneRef.current === `status:${statusID}`) setLane('all');
        return apply(api.deleteStatus(statusID));
      },
      createVocabulary: (kind, title) => apply(api.createVocabulary(kind, { title })),
      updateVocabulary: (kind, entryID, body) => apply(api.updateVocabulary(kind, entryID, body)),
      deleteVocabulary: (kind, entryID) => {
        const laneID = `${kind === 'tags' ? 'tag' : 'label'}:${entryID}`;
        if (laneRef.current === laneID) setLane('all');
        return apply(api.deleteVocabulary(kind, entryID));
      },
    };
  }, [reloadChats, reloadFocus]);

  const addTask = useCallback(async (chatID: string, title: string) => {
    await api.createTask(chatID, title);
    const context = await api.context(chatID);
    setContexts((current) => ({ ...current, [chatID]: context }));
    reloadFocus();
  }, [reloadFocus]);

  const toggleTask = useCallback(async (task: CRMTask) => {
    await api.updateTask(task.id, { toggle: true });
    setContexts((current) => Object.fromEntries(Object.entries(current).map(([id, context]) => [
      id, { ...context, tasks: context.tasks.map((item) => (item.id === task.id ? { ...item, isCompleted: !item.isCompleted } : item)) },
    ])));
    reloadFocus();
  }, [reloadFocus]);

  const deleteTask = useCallback(async (task: CRMTask) => {
    await api.deleteTask(task.id);
    setContexts((current) => Object.fromEntries(Object.entries(current).map(([id, context]) => [
      id, { ...context, tasks: context.tasks.filter((item) => item.id !== task.id) },
    ])));
    reloadFocus();
  }, [reloadFocus]);

  const selectLane = useCallback((next: string) => {
    setLane(next);
    if (next === 'focus') setActiveChatID(undefined);
  }, []);

  const activeChat = contexts[activeChatID ?? '']?.chat ?? chats.find((chat) => chat.id === activeChatID);
  const activeContext = contexts[activeChatID ?? ''];

  if (!authorization) {
    return (
      <div className="boot-screen">
        <div className="auth-brand-mark">M</div>
        <LoaderCircle size={18} className="spin" />
        Подключаем MorganCRM…
        {serverError && <p className="boot-error" role="status">{serverError} Повторяем подключение…</p>}
      </div>
    );
  }
  if (!isReady) return <AuthScreen status={authorization} onStatus={setAuthorization} />;

  const showFocus = lane === 'focus' && !activeChat;

  return (
    <div className="app-shell">
      <nav className="icon-rail" aria-label="Главная навигация">
        <button className="rail-logo" aria-label="MorganCRM"><span>M</span></button>
        <div className="rail-group">
          <RailButton title="Фокус" active={lane === 'focus'} onClick={() => selectLane('focus')}><Crosshair size={19} /></RailButton>
          <RailButton title="Все рабочие" active={lane === 'all'} onClick={() => selectLane('all')}><MessagesSquare size={19} /></RailButton>
          <RailButton title="Ожидание" active={lane === 'waiting'} onClick={() => selectLane('waiting')}><Clock3 size={19} /></RailButton>
          <RailButton title="Архив" active={lane === 'archive'} onClick={() => selectLane('archive')}><Archive size={19} /></RailButton>
          <RailButton title="Не разобраны" active={lane === 'unsorted'} onClick={() => selectLane('unsorted')}><Inbox size={19} /></RailButton>
        </div>
        <div className="rail-bottom">
          <button className="rail-button" aria-label="Справка" title="Правый клик по чату, папке или сообщению открывает действия">
            <CircleHelp size={18} />
          </button>
          <button className="rail-avatar" aria-label={authorization.accountName ?? 'Профиль'} title={authorization.accountName ?? ''}>
            {(authorization.accountName ?? 'М').slice(0, 1).toUpperCase()}
          </button>
        </div>
      </nav>

      <WorkspaceSidebar
        chats={chats}
        catalog={catalog}
        activeChatID={activeChatID}
        lane={lane}
        search={search}
        connected={isReady}
        chatsLoading={chatsLoading}
        accountName={authorization.accountName}
        chatActions={chatActions}
        catalogActions={catalogActions}
        onLane={selectLane}
        onSearch={setSearch}
        onOpenChat={(chat) => openChat(chat.id)}
      />

      <div className="main-pane">
        {activeChat ? (
          <MessageTimeline
            key={activeChat.id}
            chat={activeChat}
            catalog={catalog}
            details={details[activeChat.id]}
            typing={typing[activeChat.id]}
            chatActions={chatActions}
            page={messages[activeChat.id]}
            onEnsureOpen={ensureOpen}
            onPage={(page, direction) => handlePage(activeChat.id, page, direction)}
            onSend={(text, replyTo) => handleSend(activeChat.id, text, replyTo)}
            onSendMedia={(file, caption, replyTo) => handleSendMedia(activeChat.id, file, caption, replyTo)}
            onReaction={async (messageID, emoji, isChosen) => { await api.reaction(activeChat.id, messageID, emoji, isChosen); }}
            viewportMemory={viewportMemory.current}
          />
        ) : showFocus ? (
          <FocusDashboard
            data={focus}
            catalog={catalog}
            onOpenChat={openChat}
            onOpenFolder={(folderID) => selectLane(`folder:${folderID}`)}
            onToggleTask={(task) => void toggleTask(task)}
          />
        ) : (
          <div className="welcome-state">
            <span className="welcome-mark">M</span>
            <p className="eyebrow">MORGAN CRM</p>
            <h1>Рабочее пространство</h1>
            <p>Выберите диалог слева или откройте Фокус, чтобы увидеть ближайшие действия.</p>
            {chatsLoading && <span className="inline-loading"><LoaderCircle size={15} className="spin" /> Загружаем чаты</span>}
          </div>
        )}
        {serverError && (
          <div className="global-error" role="status">
            <span>{serverError}</span>
            <button onClick={() => setServerError('')} aria-label="Скрыть">×</button>
          </div>
        )}
      </div>

      <CRMInspector
        context={activeContext}
        actions={chatActions}
        onAddTask={(title) => (activeChatID ? addTask(activeChatID, title) : Promise.resolve())}
        onToggleTask={toggleTask}
        onDeleteTask={deleteTask}
      />
    </div>
  );
}

function RailButton({ title, active, onClick, children }: {
  title: string;
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button className={`rail-button ${active ? 'selected' : ''}`} onClick={onClick} aria-label={title} title={title}>
      {children}
    </button>
  );
}

function fileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      if (comma < 0) reject(new Error('Не удалось подготовить вложение.'));
      else resolve(result.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}
