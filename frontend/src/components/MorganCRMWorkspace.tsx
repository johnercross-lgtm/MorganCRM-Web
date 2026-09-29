'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive, Clock3, CircleHelp, Crosshair, Folder, House, ImagePlus, Inbox, LoaderCircle, MessagesSquare, Moon, Settings, SlidersHorizontal, Sun,
} from 'lucide-react';
import { AuthScreen } from './AuthScreen';
import { CRMInspector } from './CRMInspector';
import { FocusDashboard } from './FocusDashboard';
import { InstagramFormatter } from './InstagramFormatter';
import { MessageTimeline } from './MessageTimeline';
import { WorkspaceSidebar, type CatalogActions, type SidebarAspect } from './WorkspaceSidebar';
import { WorkspaceSettings } from './WorkspaceSettings';
import { WorkspaceCommandOverlay } from './WorkspaceOverlays';
import type { ChatActions } from './ChatMenu';
import { api, subscribeToEvents } from '@/lib/api';
import { isLateTemporaryMessage, markMessageFailed, mergeMessagePage, reconcileLiveMessage, removeMessages, upsertLiveMessage } from '@/lib/history';
import { EMPTY_CATALOG, optimisticMessage, upsertChat } from '@/lib/crm';
import type {
  Authorization, Chat, ChatContext, ChatDetails, CRMCatalog, CRMTask,
  FocusData, GoogleCalendarSnapshot, Message, MessagePage, ServerEvent,
  MeetingLinkSettings,
} from '@/lib/types';

type PendingSend = { draftID: string; text: string; replyTo?: string; messageID?: string };

export function MorganCRMWorkspace() {
  const [authorization, setAuthorization] = useState<Authorization>();
  const [catalog, setCatalog] = useState<CRMCatalog>(EMPTY_CATALOG);
  const [chats, setChats] = useState<Chat[]>([]);
  const [allChats, setAllChats] = useState<Chat[]>([]);
  const [chatsLoading, setChatsLoading] = useState(false);
  const [messages, setMessages] = useState<Record<string, MessagePage>>({});
  const [contexts, setContexts] = useState<Record<string, ChatContext>>({});
  const [details, setDetails] = useState<Record<string, ChatDetails>>({});
  const [typing, setTyping] = useState<Record<string, string>>({});
  const [focus, setFocus] = useState<FocusData>();
  const [googleCalendar, setGoogleCalendar] = useState<GoogleCalendarSnapshot>();
  const [meetingLink, setMeetingLink] = useState<MeetingLinkSettings>();
  const [activeChatID, setActiveChatID] = useState<string>();
  const [quickChatID, setQuickChatID] = useState<string>();
  const [lane, setLane] = useState('all');
  const [sidebarAspect, setSidebarAspect] = useState<SidebarAspect>('chats');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [instagramOpen, setInstagramOpen] = useState(false);
  const [commandMode, setCommandMode] = useState<'search' | 'new-chat'>();
  const [targetMessageID, setTargetMessageID] = useState<string>();
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [search, setSearch] = useState('');
  const [serverError, setServerError] = useState('');

  const messagesSnapshot = useRef(messages);
  messagesSnapshot.current = messages;
  const viewportMemory = useRef(new Map<string, number>());
  const openRequests = useRef(new Map<string, Promise<void>>());
  const focusRefreshTimer = useRef<number | undefined>(undefined);
  const typingTimers = useRef(new Map<string, number>());
  /** Bubbles waiting for the server, so an echo never draws a second copy. */
  const pending = useRef(new Map<string, PendingSend[]>());
  const finalizedTemporaryIDs = useRef(new Map<string, Set<string>>());
  const eventRef = useRef<(event: ServerEvent) => void>(() => undefined);
  const laneRef = useRef(lane);
  const searchRef = useRef(search);
  laneRef.current = lane;
  searchRef.current = search;

  useEffect(() => {
    const savedTheme = window.localStorage.getItem('morgancrm.theme');
    if (savedTheme === 'light' || savedTheme === 'dark') setTheme(savedTheme);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem('morgancrm.theme', theme);
  }, [theme]);

  const isReady = authorization?.state === 'ready';

  const reloadChats = useCallback(async (nextLane: string, query: string) => {
    setChatsLoading(true);
    try {
      const [nextChats, workspaceChats, nextCatalog] = await Promise.all([
        api.chats(nextLane, query),
        query ? Promise.resolve(undefined) : api.chats('crm'),
        api.catalog(),
      ]);
      setChats(nextChats);
      if (workspaceChats) setAllChats(workspaceChats);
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

  const reloadGoogleCalendar = useCallback(() => {
    void api.googleCalendar().then(setGoogleCalendar).catch(() => undefined);
  }, []);

  const reloadMeetingLink = useCallback(() => {
    void api.meetingLink().then(setMeetingLink).catch(() => undefined);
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
    if (!isReady) return;
    reloadFocus();
    reloadGoogleCalendar();
    reloadMeetingLink();
  }, [isReady, reloadFocus, reloadGoogleCalendar, reloadMeetingLink]);

  useEffect(() => {
    if (!isReady) return undefined;
    const timer = window.setTimeout(() => void reloadChats(lane, search), search ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [isReady, lane, search, reloadChats]);

  useEffect(() => {
    if (!activeChatID) return undefined;
    const chatID = activeChatID;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') void api.closeChat(chatID).catch(() => undefined);
      else void api.openChat(chatID).then((page) => {
        setMessages((current) => ({ ...current, [chatID]: mergeMessagePage(current[chatID], page, 'replace') }));
      }).catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [activeChatID]);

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
      setAllChats((current) => (current.some((chat) => chat.id === incoming.id) ? upsertChat(current, incoming) : current));
      setContexts((current) => {
        const existing = current[incoming.id];
        return existing ? { ...current, [incoming.id]: { ...existing, chat: incoming } } : current;
      });
      if (event.type === 'chat.updated') scheduleWorkspaceRefresh();
    }
    if (event.type === 'message.created' && event.message) {
      const message = event.message;
      applyLiveMessage(message, event);
      setChats((current) => current.map((chat) => (chat.id === message.chatID
        ? { ...chat, preview: message.text || message.media?.name || chat.preview, lastMessageAt: message.date }
        : chat)));
      setAllChats((current) => current.map((chat) => (chat.id === message.chatID
        ? { ...chat, preview: message.text || message.media?.name || chat.preview, lastMessageAt: message.date }
        : chat)));
    } else if ((event.type === 'message.updated' || event.type === 'message.failed') && event.message) {
      const message = event.message;
      applyLiveMessage(message, event);
    } else if (event.type === 'message.deleted' && event.chatID && event.messageID) {
      const chatID = event.chatID;
      setMessages((current) => ({
        ...current,
        [chatID]: removeMessages(current[chatID], new Set([event.messageID!])) ?? current[chatID],
      }));
    } else if (event.type === 'unread.updated' && event.chatID && typeof event.unreadCount === 'number') {
      setChats((current) => current.map((chat) => (chat.id === event.chatID ? { ...chat, unreadCount: event.unreadCount! } : chat)));
      setAllChats((current) => current.map((chat) => (chat.id === event.chatID ? { ...chat, unreadCount: event.unreadCount! } : chat)));
    }
  };

  /**
   * TDLib first gives an outgoing message a temporary negative id, then
   * replaces it with its final id in updateMessageSendSucceeded. The browser
   * needs the same replacement so the temporary spinner cannot outlive a
   * successful send.
   */
  const applyLiveMessage = (message: Message, event: ServerEvent) => {
    const previousID = event.previousMessageID;
    let finalized = finalizedTemporaryIDs.current.get(message.chatID);

    if (event.type === 'message.updated' && previousID && message.isOutgoing) {
      if (!finalized) {
        finalized = new Set<string>();
        finalizedTemporaryIDs.current.set(message.chatID, finalized);
      }
      finalized.add(previousID);

      // Keep the cache bounded during long CRM sessions.
      if (finalized.size > 256) {
        const oldest = finalized.values().next().value;
        if (oldest !== undefined) finalized.delete(oldest);
      }
    }

    // A delayed Telegram event must not resurrect a sent message's spinner.
    if (isLateTemporaryMessage(message, event.type, finalized)) {
      return;
    }

    const queue = pending.current.get(message.chatID) ?? [];
    let matchIndex = previousID
      ? queue.findIndex((entry) => entry.messageID === previousID || entry.draftID === previousID)
      : -1;
    if (matchIndex < 0 && message.isOutgoing) {
      matchIndex = queue.findIndex((entry) => entry.messageID === message.id);
      if (matchIndex < 0) {
        const awaitingTemporaryMessage = event.type === 'message.created' && message.sendingState === 'sending';
        matchIndex = queue.findIndex((entry) => entry.text === message.text
          && entry.replyTo === message.replyToMessageID
          && (!awaitingTemporaryMessage || !entry.messageID));
      }
    }

    let removeIDs: string[] = previousID ? [previousID] : [];
    if (matchIndex >= 0) {
      const matched = queue[matchIndex];
      const waitingForFinalID = event.type === 'message.created' && message.sendingState === 'sending';
      removeIDs = [...removeIDs, matched.draftID, matched.messageID].filter((id): id is string => Boolean(id));
      if (waitingForFinalID) {
        const next = [...queue];
        next[matchIndex] = { ...matched, messageID: message.id };
        pending.current.set(message.chatID, next);
        // The server has acknowledged the temporary Telegram message; keep its mapping
        // until the final-ID event arrives, but replace the local draft immediately.
        removeIDs = [matched.draftID];
      } else {
        pending.current.set(message.chatID, queue.filter((_, index) => index !== matchIndex));
      }
    }
    setMessages((current) => ({
      ...current,
      [message.chatID]: reconcileLiveMessage(current[message.chatID], message, removeIDs),
    }));
  };

  const ensureOpen = useCallback((chatID: string) => {
    const existing = openRequests.current.get(chatID);
    if (existing) return existing;
    const promise = api.openChat(chatID).then((page) => {
      setMessages((current) => ({ ...current, [chatID]: mergeMessagePage(current[chatID], page, 'replace') }));
    }).catch((error) => {
      setServerError(error instanceof Error ? error.message : 'Не удалось открыть диалог.');
    }).finally(() => openRequests.current.delete(chatID));
    openRequests.current.set(chatID, promise);
    return promise;
  }, []);

  const openChat = useCallback((chatID: string, messageID?: string) => {
    setCommandMode(undefined);
    setInstagramOpen(false);
    setSettingsOpen(false);
    setTargetMessageID(messageID);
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

  const openQuickChat = useCallback((chatID: string) => {
    setQuickChatID((current) => {
      if (current && current !== chatID) {
        void api.closeChat(current).catch(() => undefined);
      }
      return chatID;
    });

    setServerError('');
    void ensureOpen(chatID);

    void api.context(chatID).then((context) => {
      setContexts((current) => ({
        ...current,
        [chatID]: context,
      }));

      setCatalog(context.catalog);

      if (context.details) {
        setDetails((current) => ({
          ...current,
          [chatID]: context.details!,
        }));
      }
    }).catch((error) => {
      setServerError(
        error instanceof Error
          ? error.message
          : 'Не удалось загрузить диалог.',
      );
    });
  }, [ensureOpen]);

  const closeQuickChat = useCallback(() => {
    setQuickChatID((current) => {
      if (current) {
        void api.closeChat(current).catch(() => undefined);
      }
      return undefined;
    });
  }, []);

  useEffect(() => {
    if (!quickChatID) return undefined;

    const handleQuickChatKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeQuickChat();
    };

    window.addEventListener('keydown', handleQuickChatKeyDown);

    return () => {
      window.removeEventListener('keydown', handleQuickChatKeyDown);
    };
  }, [quickChatID, closeQuickChat]);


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
  const handleSend = useCallback(async (chatID: string, text: string, replyTo?: string, scheduledFor?: string, retryMessageID?: string) => {
    const existingDraft = retryMessageID
      ? messagesSnapshot.current[chatID]?.messages.find((message) => message.id === retryMessageID)
      : undefined;
    if (retryMessageID && (!existingDraft || !existingDraft.sendingState.startsWith('failed'))) return;
    const draft = existingDraft
      ? { ...existingDraft, sendingState: 'sending', isOptimistic: true }
      : optimisticMessage(chatID, text, replyTo);
    pending.current.set(chatID, [...(pending.current.get(chatID) ?? []), { draftID: draft.id, text, replyTo }]);
    setMessages((current) => ({ ...current, [chatID]: upsertLiveMessage(current[chatID], draft) }));
    try {
      const message = await api.sendMessage(chatID, text, replyTo, scheduledFor);
      const queue = pending.current.get(chatID) ?? [];
      const match = queue.find((entry) => entry.draftID === draft.id);
      // A WebSocket confirmation may win the race with the HTTP response. If
      // that confirmation already finalized the message, don't reinsert an
      // older temporary copy from this response.
      if (!match) {
        if (message.sendingState !== 'sending') {
          setMessages((current) => ({ ...current, [chatID]: upsertLiveMessage(current[chatID], message) }));
        }
        return;
      }
      if (message.sendingState === 'sending') {
        pending.current.set(chatID, queue.map((entry) => entry.draftID === draft.id ? { ...entry, messageID: message.id } : entry));
        setMessages((current) => ({
          ...current,
          [chatID]: reconcileLiveMessage(
            current[chatID], message,
            [draft.id, match.messageID].filter((id): id is string => Boolean(id)),
          ),
        }));
      } else {
        pending.current.set(chatID, queue.filter((entry) => entry.draftID !== draft.id));
        setMessages((current) => ({
          ...current,
          [chatID]: reconcileLiveMessage(
            current[chatID], message,
            [draft.id, match.messageID].filter((id): id is string => Boolean(id)),
          ),
        }));
      }
    } catch (error) {
      const queue = pending.current.get(chatID) ?? [];
      const pendingSend = queue.find((entry) => entry.draftID === draft.id);
      pending.current.set(chatID, queue.filter((entry) => entry.draftID !== draft.id));
      const reason = error instanceof Error ? error.message : 'Ошибка отправки';
      // Keep the bubble in place even when the backend could not acknowledge it.
      setMessages((current) => ({
        ...current,
        [chatID]: markMessageFailed(current[chatID], pendingSend?.messageID ?? draft.id, reason) ?? current[chatID],
      }));
      throw error;
    }
  }, []);

  const retryMessage = useCallback((chatID: string, messageID: string) => {
    const message = messagesSnapshot.current[chatID]?.messages.find((item) => item.id === messageID);
    if (!message) return Promise.resolve();
    return handleSend(chatID, message.text, message.replyToMessageID, undefined, messageID).catch(() => undefined);
  }, [handleSend]);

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
      setAllChats((current) => (current.some((chat) => chat.id === chatID) ? upsertChat(current, updated.chat) : current));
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
        const nextCatalog = await work;
        setCatalog(nextCatalog);
        await reloadChats(laneRef.current, searchRef.current);
        reloadFocus();
        return nextCatalog;
      } catch (error) {
        setServerError(error instanceof Error ? error.message : 'Не удалось сохранить изменение каталога.');
        throw error;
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

  const createFocusNote = useCallback(async (title: string, text: string) => {
    await api.createFocusNote(title, text);
    reloadFocus();
  }, [reloadFocus]);

  const updateFocusNote = useCallback(async (noteID: string, title: string, text: string) => {
    await api.updateFocusNote(noteID, title, text);
    reloadFocus();
  }, [reloadFocus]);

  const deleteFocusNote = useCallback(async (noteID: string) => {
    await api.deleteFocusNote(noteID);
    reloadFocus();
  }, [reloadFocus]);

  const selectLane = useCallback((next: string) => {
    if (activeChatID) void api.closeChat(activeChatID).catch(() => undefined);
    setInstagramOpen(false);
    setSettingsOpen(false);
    setActiveChatID(undefined);
    setTargetMessageID(undefined);
    setLane(next);
    if (next === 'focus') {
      setSidebarAspect('focus');
    } else if (next.startsWith('folder:')) {
      setSidebarAspect('projects');
    } else if (/^(status|tag|label):/.test(next)) {
      setSidebarAspect('statuses');
    } else if (next === 'unsorted' || next === 'excluded') {
      setSidebarAspect('triage');
    } else {
      setSidebarAspect('chats');
    }
  }, [activeChatID]);

  const selectSidebarAspect = useCallback((next: SidebarAspect) => {
    if (activeChatID) void api.closeChat(activeChatID).catch(() => undefined);
    setInstagramOpen(false);
    setSettingsOpen(false);
    setActiveChatID(undefined);
    setTargetMessageID(undefined);
    setSidebarAspect(next);
    if (next === 'focus') {
      setLane('focus');
      return;
    }
    if (next === 'chats') setLane('all');
    if (next === 'projects' || next === 'statuses' || next === 'triage') setLane('all');
  }, [activeChatID]);

  const activeChat = contexts[activeChatID ?? '']?.chat ?? chats.find((chat) => chat.id === activeChatID);
  const activeContext = contexts[activeChatID ?? ''];

  const quickChat =
    contexts[quickChatID ?? '']?.chat
    ?? allChats.find((chat) => chat.id === quickChatID)
    ?? focus?.todayChats.find((chat) => chat.id === quickChatID);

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

  const showFocus = lane === 'focus' && !activeChat && !settingsOpen && !instagramOpen;

  return (
    <div className={`app-shell ${!activeChatID ? 'no-inspector' : ''} ${showFocus || settingsOpen || instagramOpen ? 'focus-workspace' : ''} ${instagramOpen ? 'instagram-app-workspace' : ''}`}>
      <nav className="icon-rail" aria-label="Главная навигация">
        <button className="rail-logo" aria-label="Чаты" title="Чаты" onClick={() => selectSidebarAspect('chats')}><House size={18} /></button>
        <div className="rail-group">
          <RailButton title="Фокус" active={sidebarAspect === 'focus'} onClick={() => selectSidebarAspect('focus')}><Crosshair size={19} /></RailButton>
          <RailButton title="Все рабочие" active={sidebarAspect === 'chats' && lane === 'all'} onClick={() => selectLane('all')}><MessagesSquare size={19} /></RailButton>
          <RailButton title="Ожидание" active={sidebarAspect === 'chats' && lane === 'waiting'} onClick={() => selectLane('waiting')}><Clock3 size={19} /></RailButton>
          <RailButton title="Архив" active={sidebarAspect === 'chats' && lane === 'archive'} onClick={() => selectLane('archive')}><Archive size={19} /></RailButton>
          <RailButton title="Проекты" active={sidebarAspect === 'projects'} onClick={() => selectSidebarAspect('projects')}><Folder size={19} /></RailButton>
          <RailButton title="Статусы и метки" active={sidebarAspect === 'statuses'} onClick={() => selectSidebarAspect('statuses')}><SlidersHorizontal size={19} /></RailButton>
          <RailButton title="Разбор" active={sidebarAspect === 'triage'} onClick={() => selectSidebarAspect('triage')}><Inbox size={19} /></RailButton>
          <RailButton title="Instagram Formatter" active={instagramOpen} onClick={() => { if (activeChatID) void api.closeChat(activeChatID).catch(() => undefined); setSettingsOpen(false); setActiveChatID(undefined); setInstagramOpen(true); }}><ImagePlus size={19} /></RailButton>
        </div>
        <div className="rail-bottom">
          <RailButton title={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'} active={false} onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}>
            {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </RailButton>
          <RailButton title="Настройки" active={settingsOpen} onClick={() => { if (activeChatID) void api.closeChat(activeChatID).catch(() => undefined); setInstagramOpen(false); setSettingsOpen(true); setActiveChatID(undefined); }}><Settings size={18} /></RailButton>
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
        allChats={allChats}
        catalog={catalog}
        activeChatID={activeChatID}
        lane={lane}
        aspect={sidebarAspect}
        search={search}
        connected={isReady}
        chatsLoading={chatsLoading}
        accountName={authorization.accountName}
        chatActions={chatActions}
        catalogActions={catalogActions}
        onLane={selectLane}
        onAspect={selectSidebarAspect}
        onSearch={setSearch}
        onOpenChat={(chat) => openChat(chat.id)}
        onOpenGlobalSearch={() => setCommandMode('search')}
        onNewChat={() => setCommandMode('new-chat')}
      />

      <div className="main-pane">
        {settingsOpen ? (
          <WorkspaceSettings
            authorization={authorization}
            calendar={googleCalendar}
            onReloadCalendar={reloadGoogleCalendar}
            onSaveCalendar={async (settings) => { setGoogleCalendar(await api.configureGoogleCalendar(settings)); }}
            onConnectCalendar={() => { window.location.assign('/api/calendar/google/connect'); }}
          />
        ) : instagramOpen ? (
          <InstagramFormatter />
        ) : activeChat ? (
          <MessageTimeline
            key={activeChat.id}
            chat={activeChat}
            chatChoices={allChats}
            catalog={catalog}
            details={details[activeChat.id]}
            typing={typing[activeChat.id]}
            chatActions={chatActions}
            page={messages[activeChat.id]}
            initialTargetMessageID={targetMessageID}
            onEnsureOpen={ensureOpen}
            onPage={(page, direction) => handlePage(activeChat.id, page, direction)}
            onSend={(text, replyTo, scheduledFor) =>
              handleSend(activeChat.id, text, replyTo, scheduledFor)
            }
            onRetry={(messageID) => retryMessage(activeChat.id, messageID)}
            onSendToChat={handleSend}
            onSendMedia={(file, caption, replyTo) => handleSendMedia(activeChat.id, file, caption, replyTo)}
            primaryMeetURL={meetingLink?.primaryMeetURL ?? ''}
            onSaveMeetingLink={async (url) => { setMeetingLink(await api.configureMeetingLink(url)); }}
            onReaction={async (messageID, emoji, isChosen) => { await api.reaction(activeChat.id, messageID, emoji, isChosen); }}
            viewportMemory={viewportMemory.current}
          />
        ) : showFocus ? (
          <FocusDashboard
            data={focus}
            calendar={googleCalendar}
            catalog={catalog}
            onOpenChat={openChat}
            onOpenQuickChat={openQuickChat}
            onOpenFolder={(folderID) => selectLane(`folder:${folderID}`)}
            onToggleTask={(task) => void toggleTask(task)}
            onCreateWorkspaceNote={createFocusNote}
            onUpdateWorkspaceNote={updateFocusNote}
            onDeleteWorkspaceNote={deleteFocusNote}
            onConnectGoogleCalendar={() => { window.location.assign('/api/calendar/google/connect'); }}
            primaryMeetURL={meetingLink?.primaryMeetURL ?? ''}
            chatChoices={allChats}
            onSendMeeting={(chatID, text, scheduledFor) =>
              handleSend(chatID, text, undefined, scheduledFor)
            }
            onSaveMeetingLink={async (url) => {
              setMeetingLink(await api.configureMeetingLink(url));
            }}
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

      {quickChatID && quickChat && (
        <div
          className="quick-chat-backdrop"
          role="presentation"
          onMouseDown={closeQuickChat}
        >
          <section
            className="quick-chat-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={`Диалог с ${quickChat.title}`}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="quick-chat-toolbar">
              <span>Быстрый чат</span>

              <button
                type="button"
                aria-label="Закрыть быстрый чат"
                title="Закрыть"
                onClick={closeQuickChat}
              >
                ×
              </button>
            </div>

            <div className="quick-chat-content">
              <MessageTimeline
                key={`quick-${quickChat.id}`}
                settleScrollAfterOpen
                chat={quickChat}
                chatChoices={allChats}
                catalog={catalog}
                details={details[quickChat.id]}
                typing={typing[quickChat.id]}
                chatActions={chatActions}
                page={messages[quickChat.id]}
                onEnsureOpen={ensureOpen}
                onPage={(page, direction) =>
                  handlePage(quickChat.id, page, direction)
                }
                onSend={(text, replyTo, scheduledFor) =>
                  handleSend(quickChat.id, text, replyTo, scheduledFor)
                }
                onRetry={(messageID) =>
                  retryMessage(quickChat.id, messageID)
                }
                onSendToChat={handleSend}
                onSendMedia={(file, caption, replyTo) =>
                  handleSendMedia(
                    quickChat.id,
                    file,
                    caption,
                    replyTo,
                  )
                }
                primaryMeetURL={meetingLink?.primaryMeetURL ?? ''}
                onSaveMeetingLink={async (url) => {
                  setMeetingLink(
                    await api.configureMeetingLink(url),
                  );
                }}
                onReaction={async (
                  messageID,
                  emoji,
                  isChosen,
                ) => {
                  await api.reaction(
                    quickChat.id,
                    messageID,
                    emoji,
                    isChosen,
                  );
                }}
                viewportMemory={viewportMemory.current}
              />
            </div>
          </section>
        </div>
      )}

      {activeChatID && !showFocus && !settingsOpen && !instagramOpen && <CRMInspector
        context={activeContext}
        actions={chatActions}
        catalogActions={catalogActions}
        onAddTask={(title) => (activeChatID ? addTask(activeChatID, title) : Promise.resolve())}
        onToggleTask={toggleTask}
        onDeleteTask={deleteTask}
        chatChoices={allChats}
        primaryMeetURL={meetingLink?.primaryMeetURL ?? ''}
        onSendMeeting={(chatID, text, scheduledFor) => handleSend(chatID, text, undefined, scheduledFor)}
        onSaveMeetingLink={async (url) => { setMeetingLink(await api.configureMeetingLink(url)); }}
      />}
      {commandMode && (
        <WorkspaceCommandOverlay
          mode={commandMode}
          chats={allChats}
          pages={messages}
          onClose={() => setCommandMode(undefined)}
          onOpenChat={openChat}
        />
      )}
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
