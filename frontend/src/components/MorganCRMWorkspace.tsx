'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Archive, Briefcase, Clock3, CircleHelp, Coins, Crosshair, Folder, FolderKanban, House, MessageCircleMore, ImagePlus, Inbox, LoaderCircle, MessagesSquare, Moon, PanelRight, Settings, SlidersHorizontal, Sun,
} from 'lucide-react';
import { AuthScreen } from './AuthScreen';
import { CRMInspector } from './CRMInspector';
import { FocusDashboard } from './FocusDashboard';
import { ChatHub } from './ChatHub';
import { InstagramFormatter } from './InstagramFormatter';
import { AgentProjects } from './AgentProjects';
import { WhatsAppWorkspace } from './WhatsAppWorkspace';
import { AzerothWorkspace } from './azeroth/AzerothWorkspace';
import { AiProjectWorkspace } from './aiproject/AiProjectWorkspace';
import { OPEN_AIPROJECT_EVENT } from './AiProjectChatPanel';
import { OPEN_WHATSAPP_EVENT } from './ConnectedAccounts';
import { toMessage } from '@/lib/whatsapp-channel';
import type { WhatsAppChat, WhatsAppMessage } from '@/lib/whatsapp';
import { MessageTimeline } from './MessageTimeline';
import { ChatOrbs } from './ChatOrbs';
import { ProjectsWorkspace } from './ProjectsWorkspace';
import { FOCUS_LINKS_EVENT } from './FocusLinks';
import { TextExpander } from './TextExpander';
import { MessageDragLayer } from './MessageDrag';
import { TranslateSelection } from './TranslateSelection';
import { isMessageLane } from '@/lib/space';
import { WorkspaceSidebar, type CatalogActions, type SidebarAspect } from './WorkspaceSidebar';
import { WorkspaceSettings } from './WorkspaceSettings';
import { WorkspaceCommandOverlay } from './WorkspaceOverlays';
import { MiniAppHost } from './BotTools';
import type { ChatActions } from './ChatMenu';
import { api, subscribeToEvents } from '@/lib/api';
import { publishFileProgress } from '@/lib/file-progress';
import { PeopleProvider, type PeopleActions } from '@/lib/people-context';
import { browserSendTrace, createConversationStore, type ConversationStore } from '@/lib/message-store';
import { EMPTY_CATALOG, optimisticMessage, upsertChat } from '@/lib/crm';
import '../app/mobile.css';
import { attachSwipeNavigation, isPhone, type SwipeIntent } from '@/lib/swipe-nav';
import type {
  Authorization, Chat, ChatContext, ChatDetails, ComposerMention, CRMCatalog, CRMTask, CRMTaskInput,
  MentionFeedItem, PersonTarget,
  FocusData, CalendarSnapshot, MessagePage, ServerEvent,
  MeetingLinkSettings,
} from '@/lib/types';

const MINIMIZED_CHATS_KEY =
  'morgancrm.minimizedChats.v1';
const QUICK_CRM_KEY = 'morgancrm.quickChat.crmOpen';

/** Set only when the user flips the theme; light is the default. */
const THEME_CHOICE_KEY = 'morgancrm.theme.choice';

export function MorganCRMWorkspace() {
  const [authorization, setAuthorization] = useState<Authorization>();
  const [catalog, setCatalog] = useState<CRMCatalog>(EMPTY_CATALOG);
  const [chats, setChats] = useState<Chat[]>([]);
  const [allChats, setAllChats] = useState<Chat[]>([]);
  const [chatsLoading, setChatsLoading] = useState(false);
  /** Every message window and every send in flight, reconciled in one place. */
  const conversationStore = useRef<ConversationStore | null>(null);
  if (!conversationStore.current) conversationStore.current = createConversationStore(browserSendTrace);
  const store = conversationStore.current;
  const messages = useSyncExternalStore(store.subscribe, store.getPages, store.getPages);
  const [contexts, setContexts] = useState<Record<string, ChatContext>>({});
  const [details, setDetails] = useState<Record<string, ChatDetails>>({});
  const [typing, setTyping] = useState<Record<string, string>>({});
  const [focus, setFocus] = useState<FocusData>();
  /** Messages where you were mentioned, newest first. */
  /** `undefined` while the first pass over the groups is still running. */
  const [mentions, setMentions] = useState<MentionFeedItem[]>();
  const [calendarSnapshot, setCalendarSnapshot] = useState<CalendarSnapshot>();
  const [meetingLink, setMeetingLink] = useState<MeetingLinkSettings>();
  const [activeChatID, setActiveChatID] = useState<string>();
  const [quickChatID, setQuickChatID] = useState<string>();
  const [minimizedChatIDs, setMinimizedChatIDs] = useState<string[]>([]);
  const [minimizedChatsReady, setMinimizedChatsReady] = useState(false);
  const [lane, setLane] = useState('all');
  const [sidebarAspect, setSidebarAspect] = useState<SidebarAspect>('space');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [instagramOpen, setInstagramOpen] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [whatsappOpen, setWhatsappOpen] = useState(false);
  const [azerothOpen, setAzerothOpen] = useState(false);
  const [aiprojectOpen, setAiprojectOpen] = useState(false);
  const [aiprojectFocus, setAiprojectFocus] = useState<{ id: string; nonce: number } | undefined>();
  // A conversation's card asks the workspace to open a project in the AI Project section (declared here: hooks must precede the early returns).
  const openAiprojectRef = useRef<(projectID?: string) => void>(() => undefined);
  useEffect(() => {
    const handler = (event: Event) => openAiprojectRef.current((event as CustomEvent<{ id?: string }>).detail?.id);
    window.addEventListener(OPEN_AIPROJECT_EVENT, handler);
    return () => window.removeEventListener(OPEN_AIPROJECT_EVENT, handler);
  }, []);
  const openWhatsappRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    const handler = () => openWhatsappRef.current();
    window.addEventListener(OPEN_WHATSAPP_EVENT, handler);
    return () => window.removeEventListener(OPEN_WHATSAPP_EVENT, handler);
  }, []);
  const [agentFocus, setAgentFocus] = useState<{ name: string; nonce: number }>();
  const [commandMode, setCommandMode] = useState<'search' | 'new-chat'>();
  const [targetMessageID, setTargetMessageID] = useState<string>();
  const [theme, setTheme] = useState<'dark' | 'light'>('light');
  const [search, setSearch] = useState('');
  const [serverError, setServerError] = useState('');

  const viewportMemory = useRef(new Map<string, number>());
  const openRequests = useRef(new Map<string, Promise<void>>());
  const focusRefreshTimer = useRef<number | undefined>(undefined);
  const typingTimers = useRef(new Map<string, number>());
  const eventRef = useRef<(event: ServerEvent) => void>(() => undefined);
  const reconnectRef = useRef<() => void>(() => undefined);
  const laneRef = useRef(lane);
  const searchRef = useRef(search);
  const activeChatRef = useRef(activeChatID);
  const quickChatRef = useRef(quickChatID);
  // The client card beside a quick chat; remembered, because it is a habit.
  const [quickCRMOpen, setQuickCRMOpen] = useState(true);
  useEffect(() => {
    try {
      if (window.localStorage.getItem(QUICK_CRM_KEY) === '0') setQuickCRMOpen(false);
    } catch { /* Storage may be blocked; the card then just starts open. */ }
  }, []);
  const toggleQuickCRM = useCallback(() => {
    setQuickCRMOpen((current) => {
      try { window.localStorage.setItem(QUICK_CRM_KEY, current ? '0' : '1'); } catch { /* not essential */ }
      return !current;
    });
  }, []);
  laneRef.current = lane;
  searchRef.current = search;
  activeChatRef.current = activeChatID;
  quickChatRef.current = quickChatID;

  // Light unless the user switched to dark themselves. The old key was
  // written on every launch, so it says nothing about a choice and is ignored.
  useEffect(() => {
    try {
      const chosen = window.localStorage.getItem(THEME_CHOICE_KEY);
      if (chosen === 'light' || chosen === 'dark') setTheme(chosen);
    } catch { /* storage can be unavailable */ }
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const toggleTheme = () => setTheme((current) => {
    const next = current === 'dark' ? 'light' : 'dark';
    try { window.localStorage.setItem(THEME_CHOICE_KEY, next); } catch { /* storage can be unavailable */ }
    return next;
  });

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(
        MINIMIZED_CHATS_KEY,
      );

      if (raw) {
        const parsed = JSON.parse(raw);

        if (Array.isArray(parsed)) {
          setMinimizedChatIDs(
            parsed
              .filter(
                (value): value is string =>
                  typeof value === 'string',
              )
              .slice(-8),
          );
        }
      }
    } catch {
      // Свернутые чаты — локальное удобство.
    }

    setMinimizedChatsReady(true);
  }, []);

  useEffect(() => {
    if (!minimizedChatsReady) return;

    try {
      window.localStorage.setItem(
        MINIMIZED_CHATS_KEY,
        JSON.stringify(minimizedChatIDs),
      );
    } catch {
      // localStorage может быть заблокирован.
    }
  }, [
    minimizedChatIDs,
    minimizedChatsReady,
  ]);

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
    void api.mentionFeed().then(setMentions).catch(() => undefined);
  }, []);

  const connectCalendar = useCallback(() => {
    // macOS shows its own permission prompt the first time.
    void api.connectCalendar().then(setCalendarSnapshot).catch(() => undefined);
  }, []);
  const reloadCalendar = useCallback(() => {
    void api.calendarSnapshot().then(setCalendarSnapshot).catch(() => undefined);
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
    const unsubscribe = subscribeToEvents((event) => eventRef.current(event), () => reconnectRef.current());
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
    reloadCalendar();
    reloadMeetingLink();
  }, [isReady, reloadFocus, reloadCalendar, reloadMeetingLink]);

  useEffect(() => {
    if (!isReady) return undefined;
    const timer = window.setTimeout(() => void reloadChats(lane, search), search ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [isReady, lane, search, reloadChats]);

  useEffect(() => {
    const openProjectsRoot = () => {
      if (activeChatID) {
        void api.closeChat(activeChatID).catch(() => undefined);
      }

      setActiveChatID(undefined);
      setTargetMessageID(undefined);
      setSidebarAspect('projects');
      setLane('all');
    };

    window.addEventListener(
      'morgancrm-projects-root',
      openProjectsRoot
    );

    return () => {
      window.removeEventListener(
        'morgancrm-projects-root',
        openProjectsRoot
      );
    };
  }, [activeChatID]);

  useEffect(() => {
    if (!activeChatID) return undefined;
    const chatID = activeChatID;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') void api.closeChat(chatID).catch(() => undefined);
      else void api.openChat(chatID).then((page) => {
        store.dispatch({ type: 'page', chatID, page, direction: 'replace', origin: 'visibility' });
      }).catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [activeChatID, store]);

  eventRef.current = (event) => {
    if (event.type === 'authorization.updated') {
      void api.status().then((status) => {
        setAuthorization(status);
        if (status.state === 'ready') void reloadChats(laneRef.current, searchRef.current);
      }).catch(() => undefined);
      return;
    }
    if (event.type === 'mention.created' && event.mention) {
      const mention = event.mention;
      setMentions((current) => [mention, ...(current ?? []).filter((item) => item.id !== mention.id)].slice(0, 40));
      return;
    }
    if (event.type === 'mention.read' && event.chatID && event.messageID) {
      const key = `${event.chatID}:${event.messageID}`;
      setMentions((current) => current?.map((item) => (item.id === key ? { ...item, isUnread: false } : item)));
      return;
    }
    if (event.type === 'focus.links') {
      window.dispatchEvent(new Event(FOCUS_LINKS_EVENT));
      return;
    }
    if (event.type === 'mentions.updated') {
      void api.mentionFeed().then(setMentions).catch(() => undefined);
      return;
    }
    if (event.type === 'media.progress') {
      if (event.file) publishFileProgress(event.file);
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
    } else if (event.type === 'chat.pins' && event.chatID) {
      window.dispatchEvent(new CustomEvent('morgancrm:chat-pins', { detail: event.chatID }));
    } else if (event.type === 'message.deleted' && event.chatID && event.messageID) {
      store.dispatch({ type: 'deleted', chatID: event.chatID, messageID: event.messageID });
    } else if (event.type === 'unread.updated' && event.chatID && typeof event.unreadCount === 'number') {
      setChats((current) => current.map((chat) => (chat.id === event.chatID ? { ...chat, unreadCount: event.unreadCount! } : chat)));
      setAllChats((current) => current.map((chat) => (chat.id === event.chatID ? { ...chat, unreadCount: event.unreadCount! } : chat)));
    }
  };

  /**
   * TDLib first gives an outgoing message a temporary negative id, then
   * replaces it with its final id in updateMessageSendSucceeded. The store
   * applies that replacement against everything the HTTP answer and history
   * pages already told it, so neither can bring the temporary copy back.
   */
  const applyLiveMessage = (message: NonNullable<ServerEvent['message']>, event: ServerEvent) => {
    store.dispatch({
      type: 'live',
      chatID: message.chatID,
      event: event.type === 'message.created' ? 'created' : event.type === 'message.failed' ? 'failed' : 'updated',
      message,
      previousMessageID: event.previousMessageID,
    });
  };

  // WhatsApp: its chats are CRM clients like any other; their live messages come straight from the bridge.
  useEffect(() => {
    if (!isReady) return undefined;
    let source: EventSource | undefined;
    let timer: number | undefined;
    let stopped = false;
    const toISO = (ms: number) => new Date(ms).toISOString();
    const connect = async () => {
      try {
        const response = await fetch('/api/whatsapp/status', { cache: 'no-store' });
        const status = response.ok ? await response.json() as { phase?: string } : undefined;
        if (stopped) return;
        if (!status || status.phase === 'idle') { timer = window.setTimeout(() => void connect(), 20_000); return; }
        source = new EventSource('/api/whatsapp/events');
        source.onerror = () => {
          source?.close(); source = undefined;
          if (!stopped) timer = window.setTimeout(() => void connect(), 15_000);
        };
        source.onmessage = (event) => {
          let data: { type: string; message?: WhatsAppMessage; chat?: WhatsAppChat; chatID?: string; id?: string };
          try { data = JSON.parse(event.data); } catch { return; }
          if (data.type === 'message' && data.message) {
            store.dispatch({ type: 'live', chatID: data.message.chatID, event: 'created', message: toMessage(data.message) });
          } else if (data.type === 'deleted' && data.chatID && data.id) {
            store.dispatch({ type: 'deleted', chatID: data.chatID, messageID: data.id });
          } else if (data.type === 'chat' && data.chat) {
            const chat = data.chat;
            let known = false;
            const patch = (list: Chat[]) => list.map((item) => {
              if (item.id !== chat.id) return item;
              known = true;
              return { ...item, preview: chat.preview || item.preview, lastMessageAt: chat.lastAt > 0 ? toISO(chat.lastAt) : item.lastMessageAt, unreadCount: chat.unread };
            });
            setChats(patch);
            setAllChats(patch);
            // A chat that is not in the list yet comes with the next sync of the CRM.
            window.setTimeout(() => { if (!known) scheduleWorkspaceRefresh(); }, 12_000);
          }
        };
      } catch {
        if (!stopped) timer = window.setTimeout(() => void connect(), 20_000);
      }
    };
    void connect();
    return () => { stopped = true; window.clearTimeout(timer); source?.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady]);

  const ensureOpen = useCallback((chatID: string, origin = 'open') => {
    const existing = openRequests.current.get(chatID);
    if (existing) return existing;
    const promise = api.openChat(chatID).then((page) => {
      store.dispatch({ type: 'page', chatID, page, direction: 'replace', origin });
    }).catch((error) => {
      setServerError(error instanceof Error ? error.message : 'Не удалось открыть диалог.');
    }).finally(() => openRequests.current.delete(chatID));
    openRequests.current.set(chatID, promise);
    return promise;
  }, [store]);

  /**
   * Events sent while the socket was down are gone. The open conversations are
   * re-read so a missed confirmation cannot leave a spinner behind.
   */
  reconnectRef.current = () => {
    const chatIDs = new Set([activeChatRef.current, quickChatRef.current].filter((id): id is string => Boolean(id)));
    for (const chatID of chatIDs) void ensureOpen(chatID, 'resync');
  };

  const openChat = useCallback((chatID: string, messageID?: string) => {
    setMinimizedChatIDs((current) =>
      current.filter((id) => id !== chatID)
    );
    setCommandMode(undefined);
    setInstagramOpen(false);
    setAgentsOpen(false); setWhatsappOpen(false); setAzerothOpen(false); setAiprojectOpen(false);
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

  const closeActiveChat = useCallback(() => {
    if (!activeChatID) return;

    /*
     * Важно: lane и sidebarAspect намеренно НЕ меняем.
     *
     * Поэтому после закрытия:
     * Focus    → снова FocusDashboard
     * Chats    → снова Chat Hub
     * Projects → снова текущая папка/Project Workspace
     * Status   → снова текущий раздел
     */
    void api
      .closeChat(activeChatID)
      .catch(() => undefined);

    setActiveChatID(undefined);
    setTargetMessageID(undefined);
    setServerError('');
  }, [activeChatID]);

  /**
   * Chats open beside the main one (up to two more). The main chat keeps the
   * CRM card; each extra pane is a full conversation of its own.
   */
  const [splitChatIDs, setSplitChatIDs] = useState<string[]>([]);
  /** «Открыть рядом» was pressed: the next chat picked in the list opens beside. */
  const [pickingSplit, setPickingSplit] = useState(false);
  /** A chat from the list is being dragged over the conversation. */
  const [chatDragOver, setChatDragOver] = useState<'none' | 'zone' | 'active'>('none');
  const chatDragTimer = useRef<number | undefined>(undefined);

  const openBeside = useCallback((chatID: string) => {
    setPickingSplit(false);
    setChatDragOver('none');
    if (!activeChatRef.current) { openChat(chatID); return; }
    if (chatID === activeChatRef.current) return;
    setSplitChatIDs((current) => [...current.filter((id) => id !== chatID), chatID].slice(-2));
    void ensureOpen(chatID);
    void api.context(chatID).then((context) => {
      setContexts((current) => ({ ...current, [chatID]: context }));
      if (context.details) setDetails((current) => ({ ...current, [chatID]: context.details! }));
    }).catch(() => undefined);
  }, [ensureOpen, openChat]);

  const closeSplit = useCallback((chatID: string) => {
    setSplitChatIDs((current) => current.filter((id) => id !== chatID));
    if (chatID !== activeChatRef.current && chatID !== quickChatRef.current) void api.closeChat(chatID).catch(() => undefined);
  }, []);

  /** Closing the main chat while others are open beside it promotes the next one. */
  const closePrimary = useCallback(() => {
    const [next, ...rest] = splitChatIDs;
    if (!next) { closeActiveChat(); return; }
    if (activeChatID) void api.closeChat(activeChatID).catch(() => undefined);
    setSplitChatIDs(rest);
    openChat(next);
  }, [activeChatID, closeActiveChat, openChat, splitChatIDs]);

  useEffect(() => {
    if (!pickingSplit) return undefined;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setPickingSplit(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pickingSplit]);

  /** Keeps the "open beside" zone while list chats are dragged over; hides it shortly after. */
  const noteChatDrag = useCallback((state: 'zone' | 'active') => {
    setChatDragOver((current) => (current === state ? current : state));
    window.clearTimeout(chatDragTimer.current);
    chatDragTimer.current = window.setTimeout(() => setChatDragOver('none'), 220);
  }, []);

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

  const minimizeChat = useCallback(
    (chatID: string) => {
      setMinimizedChatIDs((current) => {
        if (current.includes(chatID)) {
          return current;
        }

        return [
          ...current,
          chatID,
        ].slice(-8);
      });

      /*
       * Минимизированный чат больше не должен считаться
       * открытым Telegram-диалогом. События при этом продолжат
       * приходить через общий event stream.
       */
      void api
        .closeChat(chatID)
        .catch(() => undefined);

      if (activeChatID === chatID) {
        setActiveChatID(undefined);
        setTargetMessageID(undefined);
      }

      if (quickChatID === chatID) {
        setQuickChatID(undefined);
      }
    },
    [
      activeChatID,
      quickChatID,
    ],
  );

  const restoreMinimizedChat = useCallback(
    (chatID: string) => {
      /*
       * Если сейчас развёрнут другой чат,
       * превращаем его в orb автоматически.
       */
      if (
        activeChatID
        && activeChatID !== chatID
      ) {
        setMinimizedChatIDs((current) => {
          const withoutTarget = current.filter(
            (id) => id !== chatID,
          );

          if (
            withoutTarget.includes(activeChatID)
          ) {
            return withoutTarget;
          }

          return [
            ...withoutTarget,
            activeChatID,
          ].slice(-8);
        });

        void api
          .closeChat(activeChatID)
          .catch(() => undefined);
      }

      openChat(chatID);
    },
    [
      activeChatID,
      openChat,
    ],
  );

  const closeMinimizedChat = useCallback(
    (chatID: string) => {
      setMinimizedChatIDs((current) =>
        current.filter(
          (id) => id !== chatID,
        )
      );

      void api
        .closeChat(chatID)
        .catch(() => undefined);
    },
    [],
  );

  useEffect(() => {
    if (!quickChatID) return undefined;

    const handleQuickChatKeyDown = (event: KeyboardEvent) => {
      // A dialog opened from the quick chat (tasks, a meeting) takes the first Esc.
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('.cc-overlay, .meeting-invite-backdrop')) closeQuickChat();
    };

    window.addEventListener('keydown', handleQuickChatKeyDown);

    return () => {
      window.removeEventListener('keydown', handleQuickChatKeyDown);
    };
  }, [quickChatID, closeQuickChat]);


  const handlePage = useCallback((chatID: string, page: MessagePage, direction: 'replace' | 'older' | 'newer') => {
    store.dispatch({ type: 'page', chatID, page, direction, origin: direction });
  }, [store]);

  /**
   * Sending.
   *
   * The bubble appears at once and carries a small pending marker; the server
   * answer replaces it in place. Nothing waits for TDLib to draw something,
   * and the echo of our own message cannot become a second copy.
  */
  const handleSend = useCallback(async (
    chatID: string, text: string, replyTo?: string, scheduledFor?: string, retryMessageID?: string,
    mentions?: ComposerMention[], quote?: { text: string; position: number },
  ) => {
    const existingDraft = retryMessageID
      ? store.getPages()[chatID]?.messages.find((message) => message.id === retryMessageID)
      : undefined;
    if (retryMessageID && (!existingDraft || !existingDraft.sendingState.startsWith('failed'))) return;
    // A retry resends the mentions its bubble already carries.
    const sentMentions: ComposerMention[] = mentions
      ?? (existingDraft?.mentions ?? []).flatMap((mention) => (
        mention.userID ? [{ offset: mention.offset, length: mention.length, userID: mention.userID }] : []
      ));
    const draft = existingDraft
      ? { ...existingDraft, sendingState: 'sending', isOptimistic: true }
      : { ...optimisticMessage(chatID, text, replyTo), mentions: sentMentions, replyQuote: replyTo ? quote?.text : undefined };
    store.dispatch({ type: 'send.started', chatID, draft, text, replyTo });
    let message: Awaited<ReturnType<typeof api.sendMessage>>;
    try {
      message = quote
        ? await api.sendMessage(chatID, text, replyTo, scheduledFor, sentMentions, quote)
        : await api.sendMessage(chatID, text, replyTo, scheduledFor, sentMentions);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Ошибка отправки';
      // Keep the bubble in place even when the backend could not acknowledge it.
      store.dispatch({ type: 'send.rejected', chatID, draftID: draft.id, reason });
      throw error;
    }
    // The WebSocket may already have finalized this message; the store decides.
    store.dispatch({ type: 'send.acknowledged', chatID, draftID: draft.id, message });
  }, [store]);

  const retryMessage = useCallback((chatID: string, messageID: string) => {
    const message = store.getPages()[chatID]?.messages.find((item) => item.id === messageID);
    if (!message) return Promise.resolve();
    return handleSend(chatID, message.text, message.replyToMessageID, undefined, messageID).catch(() => undefined);
  }, [handleSend, store]);

  const handleSendMedia = useCallback(async (
    chatID: string,
    file: File,
    caption: string,
    replyTo?: string,
    options?: {
      asVideoNote?: boolean;
      asFile?: boolean;
      asVoice?: boolean;
      duration?: number;
    },
  ) => {
    // Small files keep the JSON path; anything big is streamed as it is (base64 would swell it by a third and hold it in memory).
    const message = file.size > 16 * 1024 * 1024
      ? await api.sendMediaRaw(chatID, file, caption, replyTo, options)
      : await api.sendMedia(chatID, file.name, file.type || 'application/octet-stream', await fileAsBase64(file), caption, replyTo, options);

    store.dispatch({
      type: 'send.acknowledged',
      chatID,
      message,
    });
  }, [store]);

  const handleSendAlbum = useCallback(async (
    chatID: string,
    files: File[],
    caption: string,
    replyTo?: string,
    asFile?: boolean,
  ) => {
    const prepared = await Promise.all(files.map(async (file) => ({
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      dataBase64: await fileAsBase64(file),
    })));

    // Backend publishes album messages through the existing WebSocket.
    // Do not insert the HTTP response again: it may contain temporary IDs.
    await api.sendAlbum(chatID, prepared, caption, replyTo, asFile);
  }, []);

  const mentionChatIDs = useMemo(
    () => new Set((mentions ?? []).filter((item) => item.isUnread).map((item) => item.chatID)),
    [mentions],
  );
  // Phone layout: the client card is a full-screen sheet opened from the chat header.
  const [mobileCardOpen, setMobileCardOpen] = useState(false);
  useEffect(() => {
    const open = () => setMobileCardOpen(true);
    window.addEventListener('morgancrm:mobile-card', open);
    return () => window.removeEventListener('morgancrm:mobile-card', open);
  }, []);
  useEffect(() => { setMobileCardOpen(false); }, [activeChatID]);
  // "Open" next to a client's Agents project: go to that project in the Agents section.
  useEffect(() => {
    const open = (event: Event) => {
      const name = (event as CustomEvent<{ name?: string }>).detail?.name;
      if (!name) return;
      if (activeChatID) void api.closeChat(activeChatID).catch(() => undefined);
      setSettingsOpen(false);
      setInstagramOpen(false);
      setActiveChatID(undefined);
      setMobileCardOpen(false);
      setAzerothOpen(false); setAiprojectOpen(false);
      setAgentsOpen(true);
      setAgentFocus((current) => ({ name, nonce: (current?.nonce ?? 0) + 1 }));
    };
    window.addEventListener('morgancrm:agent-project', open);
    return () => window.removeEventListener('morgancrm:agent-project', open);
  }, [activeChatID]);
  const swipeIntent = useRef<SwipeIntent | undefined>(undefined);
  const shellRef = useRef<HTMLDivElement>(null);
  const tabBar = useRef<HTMLElement>(null);
  const tabDrag = useRef<{ id: number; from: number; moved: boolean } | undefined>(undefined);
  // iOS ignores user-scalable=no; stop the pinch here instead.
  useEffect(() => {
    const stopGesture = (event: Event) => event.preventDefault();
    const stopPinch = (event: TouchEvent) => { if (event.touches.length > 1) event.preventDefault(); };
    document.addEventListener('gesturestart', stopGesture);
    document.addEventListener('gesturechange', stopGesture);
    document.addEventListener('touchmove', stopPinch, { passive: false });
    return () => {
      document.removeEventListener('gesturestart', stopGesture);
      document.removeEventListener('gesturechange', stopGesture);
      document.removeEventListener('touchmove', stopPinch);
    };
  }, []);
  useEffect(() => {
    if (!isReady) return undefined;
    const shell = shellRef.current;
    return shell ? attachSwipeNavigation(shell, () => swipeIntent.current) : undefined;
  }, [isReady]);
  const unreadChatCount = useMemo(
    () => allChats.filter((chat) => chat.visibility === 'included' && !chat.isArchived && chat.unreadCount > 0).length,
    [allChats],
  );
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

  const addTask = useCallback(async (chatID: string, input: CRMTaskInput & { title: string }) => {
    await api.createTask(chatID, input);
    const context = await api.context(chatID);
    setContexts((current) => ({ ...current, [chatID]: context }));
    reloadFocus();
  }, [reloadFocus]);

  const editTask = useCallback(async (task: CRMTask, input: CRMTaskInput) => {
    const updated = await api.updateTask(task.id, input);
    setContexts((current) => Object.fromEntries(Object.entries(current).map(([id, context]) => [
      id, { ...context, tasks: context.tasks.map((item) => (item.id === task.id ? { ...item, ...updated } : item)) },
    ])));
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
    setAgentsOpen(false); setWhatsappOpen(false); setAzerothOpen(false); setAiprojectOpen(false);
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
    setAgentsOpen(false); setWhatsappOpen(false); setAzerothOpen(false); setAiprojectOpen(false);
    setSettingsOpen(false);
    setActiveChatID(undefined);
    setTargetMessageID(undefined);
    setSidebarAspect(next);
    if (next === 'focus') {
      setLane('focus');
      return;
    }
    if (next === 'chats' || next === 'space') setLane('all');
    if (next === 'projects' || next === 'statuses' || next === 'triage') setLane('all');
  }, [activeChatID]);

  const activeChat = contexts[activeChatID ?? '']?.chat ?? chats.find((chat) => chat.id === activeChatID);

  /**
   * Opening a person from anywhere — a participant, a sender's name, an
   * @-mention, a t.me link. Inside the quick chat the person replaces the
   * conversation there, so the quick window stays where the user is working;
   * otherwise it becomes the main conversation.
   */
  const peopleActions: PeopleActions = useMemo(() => ({
    me: authorization?.userID ? { userID: authorization.userID, username: authorization.username } : undefined,
    openPerson: async (target: PersonTarget) => {
      try {
        const chat = target.userID
          ? await api.openPrivateChat(target.userID)
          : target.username ? await api.openPublicChat(target.username) : undefined;
        if (!chat) return;
        if (quickChatRef.current) openQuickChat(chat.id);
        else openChat(chat.id);
      } catch (error) {
        setServerError(error instanceof Error ? error.message : `Не удалось открыть чат${target.name ? ` с ${target.name}` : ''}.`);
      }
    },
    saveLink: async (chatID: string, title: string, url: string) => {
      await api.createUsefulLink(chatID, { title, url });
    },
  }), [authorization?.userID, authorization?.username, openChat, openQuickChat]);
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

  const splitChats = splitChatIDs
    .filter((id) => id !== activeChat?.id)
    .map((id) => contexts[id]?.chat ?? allChats.find((chat) => chat.id === id))
    .filter((chat): chat is Chat => Boolean(chat));

  const conversationPane = (paneChat: Chat, role: 'primary' | 'split') => (
          <MessageTimeline
            key={role === 'primary' ? paneChat.id : `split-${paneChat.id}`}
            chat={paneChat}
            chatChoices={allChats}
            catalog={catalog}
            details={details[paneChat.id]}
            typing={typing[paneChat.id]}
            chatActions={chatActions}
            page={messages[paneChat.id]}
            initialTargetMessageID={role === 'primary' ? targetMessageID : undefined}
            onEnsureOpen={ensureOpen}
            onPage={(page, direction) => handlePage(paneChat.id, page, direction)}
            onSend={(text, replyTo, scheduledFor, mentions, quote) =>
              handleSend(paneChat.id, text, replyTo, scheduledFor, undefined, mentions, quote)
            }
            onRetry={(messageID) => retryMessage(paneChat.id, messageID)}
            onSendToChat={handleSend}
            onSendMedia={(file, caption, replyTo, options) =>
              handleSendMedia(
                paneChat.id,
                file,
                caption,
                replyTo,
                options,
              )
            }
            onSendAlbum={(files, caption, replyTo, asFile) =>
              handleSendAlbum(paneChat.id, files, caption, replyTo, asFile)
            }
            primaryMeetURL={meetingLink?.primaryMeetURL ?? ''}
            onSaveMeetingLink={async (url) => { setMeetingLink(await api.configureMeetingLink(url)); }}
            onReaction={async (messageID, emoji, isChosen) => { await api.reaction(paneChat.id, messageID, emoji, isChosen); }}
            viewportMemory={viewportMemory.current}
            onClose={role === 'primary' ? closePrimary : () => closeSplit(paneChat.id)}
            onMinimize={role === 'primary' ? () => minimizeChat(paneChat.id) : undefined}
            onOpenChat={(chatID) => openChat(chatID)}
            onOpenBeside={() => setPickingSplit(true)}
          />
  );

  const showFocus = lane === 'focus' && !activeChat && !settingsOpen && !instagramOpen && !agentsOpen && !whatsappOpen && !azerothOpen && !aiprojectOpen;
  const showChatHub = sidebarAspect === 'space' && !activeChat && !settingsOpen && !instagramOpen && !agentsOpen && !whatsappOpen && !azerothOpen && !aiprojectOpen;
  const showProjects = sidebarAspect === 'projects' && !activeChat && !settingsOpen && !instagramOpen && !agentsOpen && !whatsappOpen && !azerothOpen && !aiprojectOpen;

  // Which single screen a phone shows: the open chat, a full page, or the chat list.
  // Bottom tabs, in bar order; swiping left/right on a tab screen walks this list.
  const openInstagram = () => { if (activeChatID) void api.closeChat(activeChatID).catch(() => undefined); setSettingsOpen(false); setAgentsOpen(false); setWhatsappOpen(false); setAzerothOpen(false); setAiprojectOpen(false); setActiveChatID(undefined); setInstagramOpen(true); };
  const openAgents = () => { if (activeChatID) void api.closeChat(activeChatID).catch(() => undefined); setSettingsOpen(false); setInstagramOpen(false); setWhatsappOpen(false); setAzerothOpen(false); setAiprojectOpen(false); setActiveChatID(undefined); setAgentsOpen(true); };
  const openWhatsapp = () => { if (activeChatID) void api.closeChat(activeChatID).catch(() => undefined); setSettingsOpen(false); setInstagramOpen(false); setAgentsOpen(false); setAzerothOpen(false); setAiprojectOpen(false); setActiveChatID(undefined); setWhatsappOpen(true); };
  const openAzeroth = () => { if (activeChatID) void api.closeChat(activeChatID).catch(() => undefined); setSettingsOpen(false); setInstagramOpen(false); setAgentsOpen(false); setWhatsappOpen(false); setAiprojectOpen(false); setActiveChatID(undefined); setAzerothOpen(true); };
  const openAiproject = (projectID?: string) => {
    if (activeChatID) void api.closeChat(activeChatID).catch(() => undefined);
    setSettingsOpen(false); setInstagramOpen(false); setAgentsOpen(false); setWhatsappOpen(false); setAzerothOpen(false); setMobileCardOpen(false);
    setActiveChatID(undefined); setAiprojectOpen(true);
    if (projectID) setAiprojectFocus((current) => ({ id: projectID, nonce: (current?.nonce ?? 0) + 1 }));
  };
  openAiprojectRef.current = openAiproject;
  openWhatsappRef.current = openWhatsapp;
  const openSettings = () => { if (activeChatID) void api.closeChat(activeChatID).catch(() => undefined); setInstagramOpen(false); setAgentsOpen(false); setWhatsappOpen(false); setAzerothOpen(false); setAiprojectOpen(false); setSettingsOpen(true); setActiveChatID(undefined); };
  const mobileTabs: (() => void)[] = [
    () => selectSidebarAspect('space'),
    () => selectSidebarAspect('focus'),
    () => selectLane(isMessageLane(lane) ? lane : 'all'),
    () => selectSidebarAspect('projects'),
    () => selectSidebarAspect('triage'),
    openAgents,
    openInstagram,
    openSettings,
  ];
  const mobileTabIndex = settingsOpen ? 7 : instagramOpen ? 6 : agentsOpen || whatsappOpen || azerothOpen || aiprojectOpen ? 5
    : sidebarAspect === 'space' ? 0 : sidebarAspect === 'focus' ? 1 : sidebarAspect === 'chats' ? 2
    : sidebarAspect === 'triage' ? 4 : 3;
  // What a swipe means on this screen; the gesture engine (lib/swipe-nav) reads it live.
  swipeIntent.current = {
    kind: activeChat || mobileCardOpen ? 'pop' : 'tab',
    cardOpen: mobileCardOpen,
    canGo: (direction) => (mobileCardOpen || activeChat
      ? direction > 0
      : Boolean(mobileTabs[mobileTabIndex + (direction < 0 ? 1 : -1)])),
    go: (direction) => {
      if (mobileCardOpen) { setMobileCardOpen(false); return; }
      if (activeChat) { closePrimary(); return; }
      mobileTabs[mobileTabIndex + (direction < 0 ? 1 : -1)]?.();
    },
  };

  // The tab bar is one control: tap a tab, or drag along it and let go on the one you want.
  const tabButtons = () => [...(tabBar.current?.querySelectorAll<HTMLElement>('.rail-logo, .rail-group > button, .rail-bottom > button[title^="Настройки"]') ?? [])];
  const tabAt = (clientX: number) => {
    const buttons = tabButtons();
    let best = -1; let distance = Infinity;
    buttons.forEach((node, index) => {
      const box = node.getBoundingClientRect();
      const gap = Math.abs(clientX - (box.left + box.width / 2));
      if (gap < distance) { distance = gap; best = index; }
    });
    return best;
  };
  const peekTab = (index: number) => tabButtons().forEach((node, i) => node.classList.toggle('peek', i === index));
  const onTabDown = (event: React.PointerEvent) => {
    if (!isPhone()) return;
    const index = tabAt(event.clientX);
    tabDrag.current = { id: event.pointerId, from: index, moved: false };
    try { tabBar.current?.setPointerCapture?.(event.pointerId); } catch { /* not capturable: taps still work */ }
    peekTab(index);
  };
  const onTabMove = (event: React.PointerEvent) => {
    const drag = tabDrag.current;
    if (!drag || drag.id !== event.pointerId) return;
    const index = tabAt(event.clientX);
    if (index !== drag.from) drag.moved = true;
    peekTab(index);
  };
  const onTabUp = (event: React.PointerEvent) => {
    const drag = tabDrag.current;
    if (!drag || drag.id !== event.pointerId) return;
    tabDrag.current = undefined;
    try { tabBar.current?.releasePointerCapture?.(event.pointerId); } catch { /* already released */ }
    const index = tabAt(event.clientX);
    peekTab(-1);
    if (index >= 0 && index !== mobileTabIndex) mobileTabs[index]?.();
  };
  const onTabCancel = () => { tabDrag.current = undefined; peekTab(-1); };

  const mobileScreen = activeChat ? 'chat' : showFocus || showChatHub || showProjects || settingsOpen || instagramOpen || agentsOpen || whatsappOpen || azerothOpen || aiprojectOpen ? 'main' : 'list';

  return (
    <PeopleProvider value={peopleActions}>
    <div ref={shellRef} className={`app-shell m-${mobileScreen} ${mobileCardOpen ? 'm-card-open' : ''} ${!activeChatID ? 'no-inspector' : ''} ${showFocus || settingsOpen || instagramOpen || agentsOpen || whatsappOpen || azerothOpen || aiprojectOpen ? 'focus-workspace' : ''} ${instagramOpen ? 'instagram-app-workspace' : ''} ${agentsOpen || whatsappOpen || azerothOpen || aiprojectOpen ? 'agents-app-workspace' : ''}`}>
      <nav className="icon-rail" aria-label="Главная навигация" ref={tabBar} onPointerDown={onTabDown} onPointerMove={onTabMove} onPointerUp={onTabUp} onPointerCancel={onTabCancel}>
        <button className={`rail-logo ${sidebarAspect === 'space' && !settingsOpen && !instagramOpen && !agentsOpen && !whatsappOpen && !azerothOpen && !aiprojectOpen && !activeChat ? 'selected' : ''}`} data-label="Главная" aria-label="Пространство" title="Пространство" onClick={() => selectSidebarAspect('space')}><House size={18} /></button>
        <div className="rail-group">
          <RailButton short="Фокус" title="Фокус" active={sidebarAspect === 'focus'} onClick={() => selectSidebarAspect('focus')}><Crosshair size={19} /></RailButton>
          <RailButton short="Чаты" title="Сообщения" badge={unreadChatCount} active={sidebarAspect === 'chats'} onClick={() => selectLane(isMessageLane(lane) ? lane : 'all')}><MessagesSquare size={19} /></RailButton>
          <RailButton short="Папки" title="Папки и статусы" active={sidebarAspect === 'projects' || sidebarAspect === 'statuses'} onClick={() => selectSidebarAspect('projects')}><Folder size={19} /></RailButton>
          <RailButton short="Разбор" title="Разбор" active={sidebarAspect === 'triage'} onClick={() => selectSidebarAspect('triage')}><Inbox size={19} /></RailButton>
          <RailButton short="WhatsApp" title="WhatsApp" active={whatsappOpen} onClick={openWhatsapp}><MessageCircleMore size={19} /></RailButton>
          <RailButton short="Azeroth" title="Azeroth Capital" active={azerothOpen} onClick={openAzeroth}><Coins size={19} /></RailButton>
          <RailButton short="Проекты" title="AI Project: корпоративные проекты" active={aiprojectOpen} onClick={() => openAiproject()}><Briefcase size={19} /></RailButton>
          <RailButton short="Агенты" title="Проекты агентов" active={agentsOpen} onClick={openAgents}><FolderKanban size={19} /></RailButton>
          <RailButton short="Insta" title="Instagram Formatter" active={instagramOpen} onClick={openInstagram}><ImagePlus size={19} /></RailButton>
        </div>
        <div className="rail-bottom">
          <RailButton title={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'} active={false} onClick={toggleTheme}>
            {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </RailButton>
          <RailButton short="Ещё" title="Настройки" active={settingsOpen} onClick={openSettings}><Settings size={18} /></RailButton>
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
        mentionChatIDs={mentionChatIDs}
        search={search}
        connected={isReady}
        chatsLoading={chatsLoading}
        accountName={authorization.accountName}
        chatActions={chatActions}
        catalogActions={catalogActions}
        onLane={selectLane}
        onAspect={selectSidebarAspect}
        onSearch={setSearch}
        onOpenChat={(chat, event) => {
          if (pickingSplit || event?.metaKey || event?.ctrlKey) { openBeside(chat.id); return; }
          setSplitChatIDs((current) => current.filter((id) => id !== chat.id));
          openChat(chat.id);
        }}
        onOpenGlobalSearch={() => setCommandMode('search')}
        onNewChat={() => setCommandMode('new-chat')}
      />

      <div className="main-pane">
        {settingsOpen ? (
          <WorkspaceSettings
            authorization={authorization}
            calendar={calendarSnapshot}
            onReloadCalendar={reloadCalendar}
            onConnectCalendar={connectCalendar}
          />
        ) : aiprojectOpen ? (
          <AiProjectWorkspace chats={allChats} catalog={catalog} onOpenChat={(chatID) => openChat(chatID)} focus={aiprojectFocus} />
        ) : azerothOpen ? (
          <AzerothWorkspace />
        ) : whatsappOpen ? (
          <WhatsAppWorkspace />
        ) : agentsOpen ? (
          <AgentProjects chats={chats} onOpenChat={(chatID) => openChat(chatID)} onLinkChat={(chatID, name) => chatActions.patch(chatID, { agentProject: name })} focus={agentFocus} />
        ) : instagramOpen ? (
          <InstagramFormatter />
        ) : activeChat ? (
          <div
            className="split-panes"
            onDragOver={(event) => { if (event.dataTransfer.types.includes('application/morgancrm-chat')) noteChatDrag(chatDragOver === 'active' ? 'active' : 'zone'); }}
          >
            <div className="split-pane">{conversationPane(activeChat, 'primary')}</div>
            {splitChats.map((paneChat) => (
              <div className="split-pane" key={paneChat.id}>{conversationPane(paneChat, 'split')}</div>
            ))}
            {pickingSplit && (
              <div className="split-pick-banner" role="status">
                Выберите чат в списке слева — он откроется рядом
                <button type="button" onClick={() => setPickingSplit(false)}>Отмена</button>
              </div>
            )}
            {chatDragOver !== 'none' && (
              <div
                className={`split-drop-zone ${chatDragOver === 'active' ? 'active' : ''}`}
                onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; noteChatDrag('active'); }}
                onDrop={(event) => {
                  event.preventDefault();
                  const chatID = event.dataTransfer.getData('application/morgancrm-chat');
                  if (chatID) openBeside(chatID);
                }}
              >
                Отпустите — откроется рядом
              </div>
            )}
          </div>
        ) : showFocus ? (
          <FocusDashboard
            mentions={mentions}
            onOpenMention={(item) => openChat(item.chatID, item.messageID)}
            onReadMentions={(chatIDs) => {
              setMentions((current) => current?.map((item) => (chatIDs.includes(item.chatID) ? { ...item, isUnread: false } : item)));
              void Promise.all(chatIDs.map((chatID) => api.readMentions(chatID))).catch(() => reloadFocus());
            }}
            data={focus}
            calendar={calendarSnapshot}
            catalog={catalog}
            onOpenChat={openChat}
            // A phone has no room for a floating dialog: open the chat as a screen.
            onOpenQuickChat={(chatID) => (isPhone() ? openChat(chatID) : openQuickChat(chatID))}
            onOpenFolder={(folderID) => selectLane(`folder:${folderID}`)}
            onToggleTask={(task) => void toggleTask(task)}
            onCreateWorkspaceNote={createFocusNote}
            onUpdateWorkspaceNote={updateFocusNote}
            onDeleteWorkspaceNote={deleteFocusNote}
            onConnectCalendar={connectCalendar}
            primaryMeetURL={meetingLink?.primaryMeetURL ?? ''}
            chatChoices={allChats}
            onSendMeeting={(chatID, text, scheduledFor) =>
              handleSend(chatID, text, undefined, scheduledFor)
            }
            onSaveMeetingLink={async (url) => {
              setMeetingLink(await api.configureMeetingLink(url));
            }}
          />
        ) : showProjects ? (
          <ProjectsWorkspace
            catalog={catalog}
            chats={allChats}
            lane={lane}
            actions={catalogActions}
            onOpenFolder={(folderID) =>
              selectLane(`folder:${folderID}`)
            }
            onOpenRoot={() => selectSidebarAspect('projects')}
            onOpenChat={openChat}
            chatActions={chatActions}
            activeChatID={activeChatID}
          />
        ) : showChatHub ? (
          <ChatHub
            catalog={catalog}
            chats={allChats}
            lane={lane}
            actions={chatActions}
            onOpenChat={openChat}
            onLane={selectLane}
            mentionChatIDs={mentionChatIDs}
          />
        ) : (
          <div className="welcome-state">
            <span className="welcome-mark">M</span>
            <p className="eyebrow">MORGAN CRM</p>
            <h1>Сообщения</h1>
            <p>Выберите диалог слева. Вкладки над списком: новые, упоминания, ждут ответа, архив.</p>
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
            className={`quick-chat-dialog ${quickCRMOpen ? 'with-crm' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-label={`Диалог с ${quickChat.title}`}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="quick-chat-toolbar">
              <span>Быстрый чат</span>

              <span className="quick-chat-toolbar-actions">
              <button
                type="button"
                className={`quick-chat-crm-toggle ${quickCRMOpen ? 'active' : ''}`}
                aria-pressed={quickCRMOpen}
                title={quickCRMOpen ? 'Скрыть карточку CRM' : 'Показать карточку CRM: статус, папки, задачи'}
                onClick={toggleQuickCRM}
              >
                <PanelRight size={14} /> CRM
              </button>
              <button
                type="button"
                aria-label="Закрыть быстрый чат"
                title="Закрыть"
                onClick={closeQuickChat}
              >
                ×
              </button>
              </span>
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
                onSend={(text, replyTo, scheduledFor, mentions, quote) =>
                  handleSend(quickChat.id, text, replyTo, scheduledFor, undefined, mentions, quote)
                }
                onRetry={(messageID) =>
                  retryMessage(quickChat.id, messageID)
                }
                onSendToChat={handleSend}
                onSendMedia={(file, caption, replyTo, options) =>
                  handleSendMedia(
                    quickChat.id,
                    file,
                    caption,
                    replyTo,
                    options,
                  )
                }
                onSendAlbum={(files, caption, replyTo, asFile) =>
                  handleSendAlbum(quickChat.id, files, caption, replyTo, asFile)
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
                onMinimize={() => minimizeChat(quickChat.id)}
              />
              {quickCRMOpen && (
                <div className="quick-chat-crm" aria-label="Карточка CRM">
                  <CRMInspector
                    context={contexts[quickChat.id]}
                    actions={chatActions}
                    catalogActions={catalogActions}
                    onAddTask={(input) => addTask(quickChat.id, input)}
                    onUpdateTask={editTask}
                    onToggleTask={toggleTask}
                    onDeleteTask={deleteTask}
                    chatChoices={allChats}
                    primaryMeetURL={meetingLink?.primaryMeetURL ?? ''}
                    onSendMeeting={(chatID, text, scheduledFor) => handleSend(chatID, text, undefined, scheduledFor)}
                    onSaveMeetingLink={async (url) => { setMeetingLink(await api.configureMeetingLink(url)); }}
                  />
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {activeChatID && !showFocus && !settingsOpen && !instagramOpen && !agentsOpen && !whatsappOpen && !azerothOpen && !aiprojectOpen && <div className="mobile-card-sheet"><div className="mobile-card-bar"><strong>Карточка клиента</strong><button type="button" onClick={() => setMobileCardOpen(false)}>Готово</button></div><CRMInspector
        context={activeContext}
        actions={chatActions}
        catalogActions={catalogActions}
        onAddTask={(input) => (activeChatID ? addTask(activeChatID, input) : Promise.resolve())}
        onUpdateTask={editTask}
        onToggleTask={toggleTask}
        onDeleteTask={deleteTask}
        chatChoices={allChats}
        primaryMeetURL={meetingLink?.primaryMeetURL ?? ''}
        onSendMeeting={(chatID, text, scheduledFor) => handleSend(chatID, text, undefined, scheduledFor)}
        onSaveMeetingLink={async (url) => { setMeetingLink(await api.configureMeetingLink(url)); }}
      /></div>}
      <TextExpander />
      <MessageDragLayer onOpenChat={(chatID) => openChat(chatID)} />
      <TranslateSelection />
      <ChatOrbs
        chats={allChats}
        catalog={catalog}
        chatIDs={minimizedChatIDs}
        onRestore={restoreMinimizedChat}
        onPeek={openQuickChat}
        onClose={closeMinimizedChat}
      />

      <MiniAppHost activeChatID={activeChatID} />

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
    </PeopleProvider>
  );
}

function RailButton({ title, short, active, onClick, children, badge }: {
  title: string;
  /** Caption under the icon in the phone tab bar. */
  short?: string;
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  /** A count worth seeing from anywhere, e.g. unread chats. */
  badge?: number;
}) {
  return (
    <button className={`rail-button ${active ? 'selected' : ''}`} data-label={short} onClick={onClick} aria-label={badge ? `${title}: ${badge}` : title} title={title}>
      {children}
      {badge ? <span className="rail-badge">{badge > 99 ? '99+' : badge}</span> : null}
    </button>
  );
}

function fileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onerror = () => {
      reject(new Error('Не удалось прочитать файл.'));
    };

    reader.onload = () => {
      const result =
        typeof reader.result === 'string'
          ? reader.result
          : '';

      /*
       * Не ищем первую запятую.
       *
       * MediaRecorder может вернуть MIME:
       * video/mp4;codecs=avc1.42E01E,mp4a.40.2
       *
       * Поэтому первая запятая может принадлежать списку codecs,
       * а не быть разделителем data URL.
       */
      const marker = ';base64,';
      const markerIndex = result.indexOf(marker);

      if (markerIndex < 0) {
        reject(
          new Error(
            `Не удалось подготовить вложение (${file.type || 'unknown MIME'}).`
          )
        );
        return;
      }

      const base64 = result.slice(
        markerIndex + marker.length
      );

      if (!base64) {
        reject(new Error('Получен пустой файл.'));
        return;
      }

      resolve(base64);
    };

    reader.readAsDataURL(file);
  });
}
