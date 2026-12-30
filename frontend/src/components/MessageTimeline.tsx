'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import dynamic from 'next/dynamic';
import { EmojiStyle, Theme, type EmojiClickData } from 'emoji-picker-react';
import {
  ArrowDown, ArrowUp, CalendarClock, Check, CheckCheck, CheckSquare, Clock3, Copy, CornerUpLeft, Download, Forward, LoaderCircle,
  Maximize2, Mic, MoreHorizontal, Pause, Pencil, Pin, Play, Send, Share2, Smile, SmilePlus, Trash2, TriangleAlert, Video, X,
} from 'lucide-react';
import { ChatAvatar } from './ChatAvatar';
import { BotBar, InlineKeyboard, ReplyKeyboard } from './BotTools';
import { PinnedBar } from './PinnedBar';
import { ChatMaterials } from './ChatMaterials';
import { ConversationHeader } from './ConversationHeader';
import { DocumentAttachment } from './DocumentAttachment';
import { Transcript } from './Transcript';
import { QuickReplies } from './QuickReplies';
import { MessageText } from './MessageText';
import { usePeople } from '@/lib/people-context';
import {
  activeMentionQuery, insertMention, matchParticipants, placeMentions, type PendingMention,
} from '@/lib/mentions';
import { loadChatParticipants } from '@/lib/participants';
import { MediaRecorderDialog } from './MediaRecorderDialog';
import { MeetingInviteDialog } from './MeetingInviteDialog';
import { TaskFromMessagesAiProject } from './aiproject/TaskFromMessages';
import { FloatingPanel, MenuHeading, MenuItem, MenuSeparator, useAnchoredMenu } from './ui/Menu';
import type { ChatActions } from './ChatMenu';
import { api } from '@/lib/api';
import type { BotInfo, ReplyMarkup } from '@/lib/types';
import { formatDateTime, formatTime, initials, messagePreview } from '@/lib/crm';
import { chatsLabel, ForwardDialog } from './ForwardDialog';
import { ExportHistoryDialog } from './ExportHistoryDialog';
import { QuoteSelection, type ReplyQuote } from './QuoteSelection';
import { armMessageDrag, type DragPayload } from './MessageDrag';
import {
  appendToNote, DeleteMessagesDialog, isSelectable, messagesCount, SelectionToolbar, selectionRange, selectionText, TaskFromMessagesDialog,
} from './MessageSelection';

/** The timeline the user last touched; selection shortcuts belong to it alone. */
let activeTimeline: symbol | undefined;
import { groupMediaAlbums } from '@/lib/album-layout';
import { isNearBottom, offsetAfterPrepend, rememberViewport, viewportFor } from '@/lib/timeline-behavior';
import type {
  Chat, ChatDetails, ChatParticipant, ComposerMention, CRMCatalog, DateValue, Message, MessagePage, ReactionOption,
} from '@/lib/types';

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
  onSend: (
    text: string, replyTo?: string, scheduledFor?: string, mentions?: ComposerMention[],
    quote?: { text: string; position: number },
  ) => Promise<void>;
  onRetry: (messageID: string) => Promise<void>;
  onSendToChat?: (chatID: string, text: string, replyTo?: string, scheduledFor?: string) => Promise<void>;
  onSendMedia: (
    file: File,
    caption: string,
    replyTo?: string,
    options?: {
      asVideoNote?: boolean;
      asFile?: boolean;
      asVoice?: boolean;
      duration?: number;
    },
  ) => Promise<void>;
  onSendAlbum: (files: File[], caption: string, replyTo?: string, asFile?: boolean) => Promise<void>;
  onReaction: (messageID: string, emoji: string, isChosen: boolean) => Promise<void>;
  primaryMeetURL?: string;
  onSaveMeetingLink?: (url: string) => Promise<void>;
  viewportMemory: Map<string, number>;
  settleScrollAfterOpen?: boolean;
  onMinimize?: () => void;
  onClose?: () => void;
  /** Opens another chat, e.g. the one a message was just forwarded to. */
  onOpenChat?: (chatID: string) => void;
  /** Asks the workspace to open another chat beside this one. */
  onOpenBeside?: () => void;
};

/** Rough height of a timeline row from its text and attachments; measured exactly once it is drawn. */
/** Heights rows really had when last drawn (per chat width): coming back to a chat or re-loading history starts from true sizes. */
const measuredHeights = new Map<string, number>();
const MAX_MEASURED = 20000;

function estimateRowHeight(entry?: { message: Message; members: Message[] }): number {
  if (!entry) return 96;
  const { message, members } = entry;
  const text = message.text ?? '';
  const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 54)), 0);
  let height = 52 + (text ? lines * 21 : 0);
  const media = message.media;
  if (members.length > 1) height += Math.ceil(members.length / 2) * 190;
  else if (media?.kind === 'photo' || media?.kind === 'video') {
    const ratio = media.width && media.height ? media.width / media.height : 4 / 3;
    height += Math.round(Math.min(380, Math.max(120, 330 / ratio)));
  } else if (media) height += 64;
  return Math.min(900, height);
}

/** Telegram takes files up to 2 GB from an ordinary account; they are streamed, not held in memory. */
const MAX_UPLOAD_BYTES = 2 * 1000 * 1024 * 1024;

/** What Telegram says may be done with one message. Asked, never assumed. */
type MessageCapabilities = { canBeEdited: boolean; canBeDeletedForSelf: boolean; canBeDeletedForAll: boolean };

export function MessageTimeline(props: Props) {
  const { chat, page } = props;
  const chatID = chat.id;
  const messages = page?.messages ?? [];
  const keyMemory = useRef<{ previous: ReturnType<typeof groupMediaAlbums>; alias: Map<string, string>; chatID: string }>({ previous: [], alias: new Map(), chatID });
  // A message you send changes its id on the way (local draft → Telegram's temporary id → final id). The row keeps ONE key
  // through all of that, so it is updated in place instead of vanishing and being drawn again.
  const entries = useMemo(() => {
    const memory = keyMemory.current;
    const fresh = groupMediaAlbums(messages);
    if (memory.chatID !== chatID) { memory.chatID = chatID; memory.previous = []; memory.alias.clear(); }
    const current = fresh.map((entry) => (memory.alias.has(entry.key) ? { ...entry, key: memory.alias.get(entry.key)! } : entry));
    const before = new Set(memory.previous.map((entry) => entry.key));
    const now = new Set(current.map((entry) => entry.key));
    const gone = memory.previous.filter((entry) => !now.has(entry.key) && entry.message.isOutgoing);
    const stable = current.map((entry, i) => {
      if (before.has(entry.key) || !entry.message.isOutgoing) return entry;
      const index = gone.findIndex((old) => old.message.text === entry.message.text
        && old.members.length === entry.members.length
        && (old.message.media?.name ?? '') === (entry.message.media?.name ?? ''));
      if (index < 0) return entry;
      const [old] = gone.splice(index, 1);
      memory.alias.set(fresh[i].key, old.key);
      return { ...entry, key: old.key };
    });
    memory.previous = stable;
    if (memory.alias.size > 400) for (const k of [...memory.alias.keys()].slice(0, 200)) memory.alias.delete(k);
    return stable;
  }, [messages, chatID]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const prependRef = useRef<{ scrollTop: number; scrollHeight: number; anchorKey?: string; anchorOffset?: number } | null>(null);
  const newerRequestRef = useRef(false);
  const quickOpenUserInteracted = useRef(false);
  const didInitializeScroll = useRef(false);
  /** While a chat opens its rows are measured and the view settles at the bottom; that is hidden behind a loading bar. */
  const [opening, setOpening] = useState(!props.initialTargetMessageID);
  const nearBottomRef = useRef(true);
  const previousLastID = useRef<string | undefined>(undefined);
  const initialUnreadCount = useRef(Math.max(0, chat.unreadCount));
  const requestedCursors = useRef(new Set<string>());
  const draftReplyRestoredForChat = useRef<string | undefined>(undefined);
  const ensureOpen = useRef(props.onEnsureOpen);
  const onPage = useRef(props.onPage);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [historyErrorDirection, setHistoryErrorDirection] = useState<'older' | 'newer'>('older');
  const [reply, setReply] = useState<Message | undefined>();
  const [bot, setBot] = useState<BotInfo | undefined>();
  const [materialsOpen, setMaterialsOpen] = useState(false);
  useEffect(() => { setMaterialsOpen(false); }, [chat.id]);
  const [hiddenKeyboardID, setHiddenKeyboardID] = useState<string | undefined>();
  useEffect(() => {
    setBot(undefined);
    if (chat.kind !== 'privateChat' && chat.kind !== 'bot') return;
    let cancelled = false;
    void Promise.resolve().then(() => api.botInfo(chat.id)).then((info) => { if (!cancelled && info?.isBot) setBot(info); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [chat.id, chat.kind]);
  // The newest keyboard a bot sent applies until a later message removes it.
  const replyKeyboard = useMemo<{ id: string; markup: ReplyMarkup } | undefined>(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const markup = messages[index].replyMarkup;
      if (!markup) continue;
      if (markup.kind === 'keyboard') return { id: messages[index].id, markup };
      if (markup.kind === 'remove') return undefined;
    }
    return undefined;
  }, [messages]);
  /** Part of `reply` chosen with «Цитировать»; dropped when the reply changes. */
  const [replyQuote, setReplyQuote] = useState<ReplyQuote>();
  useEffect(() => { if (!reply) setReplyQuote(undefined); }, [reply]);
  const [editing, setEditing] = useState<Message | undefined>();
  const [unseenCount, setUnseenCount] = useState(0);
  // On a phone «Вниз» shows only while the list is moving.
  const [scrollingNow, setScrollingNow] = useState(false);
  const scrollIdle = useRef<number | undefined>(undefined);
  const userScrolling = useRef(false);
  useEffect(() => () => window.clearTimeout(scrollIdle.current), []);
  const [composerError, setComposerError] = useState('');
  const [quotedContext, setQuotedContext] = useState<{ target: string; page: MessagePage } | undefined>();
  const [capabilities, setCapabilities] = useState<Record<string, MessageCapabilities>>({});
  const [availableReactionsByChatID, setAvailableReactionsByChatID] = useState<Record<string, Record<string, ReactionOption[]>>>({});
  const [selectedIDs, setSelectedIDs] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<{ url: string; name: string }>();
  const [forwardDraft, setForwardDraft] = useState<Message[]>();
  const [notice, setNotice] = useState<{ text: string; action?: { label: string; run: () => void } }>();
  const [deleteDraft, setDeleteDraft] = useState<Message[]>();
  const [taskDraft, setTaskDraft] = useState<Message[]>();
  const [aiTaskDraft, setAiTaskDraft] = useState<Message[]>();
  /** Open export dialog; the IDs of a selection when it was opened from one. */
  const [exportDraft, setExportDraft] = useState<{ selectedIDs: string[] }>();
  const selectionAnchor = useRef<string | undefined>(undefined);
  const dragSelect = useRef<{ anchor: string; adding: boolean; base: Set<string> } | undefined>(undefined);
  const timelineToken = useRef(Symbol('timeline'));
  const selecting = selectedIDs.size > 0;

  ensureOpen.current = props.onEnsureOpen;
  onPage.current = props.onPage;

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    // A close guess of each row's height, so rows measured later hardly change the layout under the person's finger.
    estimateSize: (index) => {
      const entry = entries[index];
      const width = scrollRef.current?.clientWidth ?? 0;
      return (entry && measuredHeights.get(`${Math.round(width / 40)}:${entry.key}`)) || estimateRowHeight(entry);
    },
    initialRect: { width: 1200, height: 640 },
    // Rows well outside the screen are already drawn and measured, so corrections happen out of sight while scrolling.
    overscan: 24,
    getItemKey: (index) => entries[index]?.key ?? index,
  });

  const virtualRows = virtualizer.getVirtualItems();

  // Remember the real height of every row that has been drawn and measured.
  useEffect(() => {
    const width = Math.round((scrollRef.current?.clientWidth ?? 0) / 40);
    const measured = (virtualizer as unknown as { elementsCache?: Map<unknown, unknown> }).elementsCache;
    for (const row of virtualRows) {
      if (measured && !measured.has(row.key)) continue;
      measuredHeights.set(`${width}:${String(row.key)}`, row.size);
    }
    if (measuredHeights.size > MAX_MEASURED) {
      for (const key of [...measuredHeights.keys()].slice(0, MAX_MEASURED / 4)) measuredHeights.delete(key);
    }
  });
  const oldestID = page?.oldestID;

  useEffect(() => {
    ensureOpen.current(chatID);
    setSelectedIDs(new Set());
    selectionAnchor.current = undefined;
    setPreview(undefined);
    setReply(undefined);
    draftReplyRestoredForChat.current = undefined;
    setAvailableReactionsByChatID({});
  }, [chatID]);

  useEffect(() => {
    if (!page) return;

    const replyID = chat.draftReplyToMessageID;

    if (!replyID) {
      if (draftReplyRestoredForChat.current !== chatID) {
        draftReplyRestoredForChat.current = chatID;
      }
      return;
    }

    if (draftReplyRestoredForChat.current === chatID) {
      return;
    }

    const draftReply = messages.find(
      (message) => message.id === replyID,
    );

    if (!draftReply) {
      // It may appear after loading another history page.
      return;
    }

    draftReplyRestoredForChat.current = chatID;
    setReply(draftReply);
  }, [
    chatID,
    chat.draftReplyToMessageID,
    messages,
    page,
  ]);

  /** Toggles a message (an album as a whole); every ID ends in the same state. */
  const toggleSelected = useCallback((ids: string[]) => {
    setSelectedIDs((current) => {
      const next = new Set(current);
      const on = !ids.every((id) => current.has(id));
      for (const id of ids) on ? next.add(id) : next.delete(id);
      return next;
    });
    selectionAnchor.current = ids[0];
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedIDs(new Set());
    selectionAnchor.current = undefined;
  }, []);

  /** Selected messages in timeline order. */
  const selectedMessages = useMemo(
    () => messages.filter((message) => selectedIDs.has(message.id) && isSelectable(message)),
    [messages, selectedIDs],
  );
  const selectableCount = useMemo(() => messages.filter(isSelectable).length, [messages]);

  /**
   * A press on a message while selecting (or on its check circle): toggles
   * it, Shift extends from the last one, and dragging over more messages
   * selects (or clears) the whole run.
   */
  const pressSelect = useCallback((ids: string[], shift: boolean) => {
    const target = ids[0];
    if (shift && selectionAnchor.current) {
      const range = selectionRange(messages, selectionAnchor.current, ids.at(-1)!);
      setSelectedIDs((current) => new Set([...current, ...range, ...ids]));
      return;
    }
    const adding = !ids.every((id) => selectedIDs.has(id));
    dragSelect.current = { anchor: target, adding, base: new Set(selectedIDs) };
    toggleSelected(ids);
  }, [messages, selectedIDs, toggleSelected]);

  const enterSelect = useCallback((ids: string[]) => {
    const drag = dragSelect.current;
    if (!drag) return;
    const range = new Set([...selectionRange(messages, drag.anchor, ids.at(-1)!), ...selectionRange(messages, drag.anchor, ids[0])]);
    const next = new Set(drag.base);
    for (const id of range) drag.adding ? next.add(id) : next.delete(id);
    setSelectedIDs(next);
  }, [messages]);

  useEffect(() => {
    const token = timelineToken.current;
    return () => { if (activeTimeline === token) activeTimeline = undefined; };
  }, []);

  useEffect(() => {
    const stop = () => { dragSelect.current = undefined; };
    window.addEventListener('mouseup', stop);
    window.addEventListener('blur', stop);
    return () => { window.removeEventListener('mouseup', stop); window.removeEventListener('blur', stop); };
  }, []);

  const downloadFiles = useCallback((files: Message[]) => {
    files.forEach((message, index) => {
      // Spaced out: browsers drop a burst of simultaneous downloads.
      window.setTimeout(() => {
        const link = document.createElement('a');
        link.href = api.mediaURL(message.media!.fileID!);
        link.download = message.media!.name || `telegram-${message.id}`;
        link.rel = 'noopener';
        document.body.appendChild(link);
        link.click();
        link.remove();
      }, index * 350);
    });
  }, []);

  // Photos of the selection are fetched ahead of the click: Safari only lets
  // the clipboard be written inside the tap itself, never after an await.
  const photoCache = useRef(new Map<string, { png: Blob; dataURL: string } | null>());
  const loadPhoto = useCallback(async (message: Message) => {
    const media = message.media!;
    const key = (media.fullFileID || media.fileID)!;
    const hit = photoCache.current.get(key);
    if (hit !== undefined) return hit;
    try {
      const png = await clipboardImageBlob(await fetchImageBlob(api.mediaURL(key), media.name || 'photo.jpg'));
      const dataURL = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(png);
      });
      const loaded = { png, dataURL };
      photoCache.current.set(key, loaded);
      return loaded;
    } catch {
      return null; // not cached on purpose: a later attempt may succeed
    }
  }, []);
  const collageCache = useRef(new Map<string, Blob>());
  const collageFor = useCallback(async (photos: Message[]) => {
    const key = photos.map((message) => message.media!.fullFileID || message.media!.fileID).join('|');
    const hit = collageCache.current.get(key);
    if (hit) return { key, blob: hit };
    const loaded = await Promise.all(photos.map(loadPhoto));
    if (loaded.some((entry) => !entry)) return { key, blob: undefined };
    const blob = await collagePNG(loaded.map((entry) => entry!.png)).catch(() => undefined);
    if (blob) collageCache.current.set(key, blob);
    return { key, blob };
  }, [loadPhoto]);
  const isPhoto = (message: Message) => /photo/i.test(message.media?.kind ?? '') && Boolean(message.media?.fullFileID || message.media?.fileID);
  useEffect(() => {
    if (selectedMessages.length > 30) return;
    const photos = selectedMessages.filter(isPhoto);
    photos.forEach((message) => void loadPhoto(message));
    if (photos.length > 1) void collageFor(photos);
  }, [collageFor, loadPhoto, selectedMessages]);

  /**
   * Text plus attachments. The clipboard can carry text and pictures but not
   * arbitrary files, so photos travel inside the HTML flavour (and as the
   * image flavour when there is exactly one), and every other attachment is
   * saved next to the copy instead of being silently dropped.
   */
  const copySelected = useCallback(() => {
    const text = selectionText(selectedMessages, chat.title);
    const photos = selectedMessages.filter(isPhoto);
    const others = selectedMessages.filter((message) => message.media?.fileID && !photos.includes(message));
    if (!text && !photos.length && !others.length) return;

    const render = (loaded: Map<Message, { png: Blob; dataURL: string } | null>) => {
      const pngs: Blob[] = [];
      const parts: string[] = [];
      for (const message of selectedMessages) {
        const piece: string[] = [];
        const photo = loaded.get(message);
        if (photo) {
          pngs.push(photo.png);
          piece.push(`<img src="${photo.dataURL}" alt="${escape(message.media?.name || 'Фото')}">`);
        }
        if (message.text) piece.push(`<p>${escape(message.text)}</p>`);
        else if (!photos.includes(message) && message.media) piece.push(`<p>[${escape(message.media.name || 'Файл')}]</p>`);
        if (piece.length) parts.push(piece.join(''));
      }
      return { pngs, html: `<div>${parts.join('<br>')}</div>` };
    };
    const finish = (pngCount: number, textOnly: boolean) => {
      if (others.length) downloadFiles(others);
      const extra = [
        pngCount ? `фото: ${pngCount}` : '',
        others.length ? `файлов скачано: ${others.length}` : '',
      ].filter(Boolean).join(', ');
      setNotice({ text: textOnly
        ? `Скопирован только текст: ${messagesCount(selectedMessages.length)}`
        : `Скопировано: ${messagesCount(selectedMessages.length)}${extra ? ` (${extra})` : ''}` });
    };
    const fail = () => setComposerError('Браузер не дал доступ к буферу обмена.');
    const plainOnly = () => {
      const done = () => finish(0, true);
      if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(text).then(done, () => (copyRichFallback(`<div>${escape(text)}</div>`) ? done() : fail()));
      else if (copyRichFallback(`<div>${escape(text)}</div>`)) done();
      else fail();
    };

    const cached = new Map<Message, { png: Blob; dataURL: string } | null>();
    photos.forEach((message) => {
      const media = message.media!;
      const hit = photoCache.current.get((media.fullFileID || media.fileID)!);
      if (hit) cached.set(message, hit);
    });
    const collageKey = photos.map((message) => message.media!.fullFileID || message.media!.fileID).join('|');
    const cachedCollage = photos.length > 1 ? collageCache.current.get(collageKey) : undefined;
    const ready = cached.size === photos.length && (photos.length < 2 || Boolean(cachedCollage));
    const canWrite = Boolean(navigator.clipboard?.write) && typeof ClipboardItem !== 'undefined';

    if (ready) {
      // Everything is in memory, so the write happens inside the tap.
      const { pngs, html } = render(cached);
      if (canWrite) {
        const item: Record<string, Blob> = {
          'text/plain': new Blob([text], { type: 'text/plain' }),
          'text/html': new Blob([html], { type: 'text/html' }),
        };
        if (pngs.length === 1) item['image/png'] = pngs[0];
        else if (cachedCollage) item['image/png'] = cachedCollage;
        navigator.clipboard.write([new ClipboardItem(item)]).then(
          () => finish(pngs.length, false),
          () => (copyRichFallback(html) ? finish(pngs.length, false) : plainOnly()),
        );
      } else if (copyRichFallback(html)) finish(pngs.length, false);
      else plainOnly();
      return;
    }

    // Photos still loading: hand the clipboard promises so the tap is honoured.
    const payload = Promise.all(photos.map(async (message) => [message, await loadPhoto(message)] as const))
      .then((entries) => render(new Map(entries)));
    if (canWrite) {
      const item: Record<string, Promise<Blob>> = {
        'text/plain': Promise.resolve(new Blob([text], { type: 'text/plain' })),
        'text/html': payload.then(({ html }) => new Blob([html], { type: 'text/html' })),
      };
      if (photos.length === 1) item['image/png'] = payload.then(({ pngs }) => { if (!pngs[0]) throw new Error('no photo'); return pngs[0]; });
      else if (photos.length > 1) item['image/png'] = collageFor(photos).then(({ blob }) => { if (!blob) throw new Error('no collage'); return blob; });
      navigator.clipboard.write([new ClipboardItem(item)]).then(
        async () => finish((await payload).pngs.length, false),
        async () => { const { pngs, html } = await payload; if (copyRichFallback(html)) finish(pngs.length, false); else plainOnly(); },
      );
    } else {
      void payload.then(({ pngs, html }) => (copyRichFallback(html) ? finish(pngs.length, false) : plainOnly()));
    }
  }, [chat.title, collageFor, downloadFiles, loadPhoto, selectedMessages]);

  const downloadSelected = useCallback(() => {
    const files = selectedMessages.filter((message) => message.media?.fileID);
    downloadFiles(files);
    if (files.length) setNotice({ text: `Скачиваю ${files.length === 1 ? 'файл' : `${files.length} файла(ов)`}` });
  }, [downloadFiles, selectedMessages]);

  const noteSelected = useCallback(async () => {
    if (!selectedMessages.length) return;
    try {
      await props.chatActions.patch(chatID, { note: appendToNote(chat.note ?? '', selectedMessages, chat.title) });
      clearSelection();
      setNotice({ text: `Добавлено в заметку клиента: ${messagesCount(selectedMessages.length)}` });
    } catch (error) {
      setComposerError(error instanceof Error ? error.message : 'Не удалось сохранить заметку.');
    }
  }, [chat.note, chat.title, chatID, clearSelection, props.chatActions, selectedMessages]);

  const replyToSelected = useCallback(() => {
    const [only] = selectedMessages;
    if (!only) return;
    setReply(only);
    clearSelection();
    requestAnimationFrame(() => sectionRef.current?.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus());
  }, [clearSelection, selectedMessages]);

  /** What a drag from this message carries: the selection it is part of, or its album. */
  const dragPayloadFor = useCallback((message: Message, members?: Message[]): DragPayload | undefined => {
    const carried = selectedIDs.has(message.id) ? selectedMessages : (members?.length ? members : [message]);
    const usable = carried.filter(isSelectable);
    return usable.length ? { fromChatID: chatID, fromTitle: chat.title, messages: usable } : undefined;
  }, [chat.title, chatID, selectedIDs, selectedMessages]);

  /** Delete for one message (its album) or for the selection it belongs to. */
  const deleteFrom = useCallback((message: Message, members?: Message[]) => {
    if (selectedIDs.has(message.id)) setDeleteDraft(selectedMessages);
    else setDeleteDraft(members?.length ? members : [message]);
  }, [selectedIDs, selectedMessages]);

  /** Opens the forward dialog for these messages, in the order they were written. */
  const openForward = useCallback((ids: Iterable<string>) => {
    const wanted = new Set(ids);
    const picked = messages.filter((message) => wanted.has(message.id) && !message.isOptimistic && !message.serviceText);
    if (picked.length) setForwardDraft(picked);
  }, [messages]);

  /** A single message's own forward: the whole selection when it is part of one, its album otherwise. */
  const forwardFrom = useCallback((message: Message, members?: Message[]) => {
    if (selectedIDs.has(message.id)) openForward(selectedIDs);
    else openForward(members?.length ? members.map((member) => member.id) : [message.id]);
  }, [openForward, selectedIDs]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(undefined), 7000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Selection shortcuts, only in the timeline last touched and never while typing.
  const dialogOpen = Boolean(forwardDraft || deleteDraft || taskDraft || aiTaskDraft || exportDraft);
  useEffect(() => {
    if (!selecting || dialogOpen) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (activeTimeline && activeTimeline !== timelineToken.current) return;
      const typing = (event.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"]');
      const meta = event.metaKey || event.ctrlKey;
      if (event.key === 'Escape') {
        // Before the quick chat's own Esc, which would close it.
        event.preventDefault();
        event.stopImmediatePropagation();
        clearSelection();
        return;
      }
      if (typing) return;
      if (meta && event.code === 'KeyA') {
        event.preventDefault();
        setSelectedIDs(new Set(messages.filter(isSelectable).map((message) => message.id)));
      } else if (meta && event.code === 'KeyC' && !window.getSelection()?.toString()) {
        event.preventDefault();
        copySelected();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        setDeleteDraft(selectedMessages);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [clearSelection, copySelected, dialogOpen, messages, selectedMessages, selecting]);

  useLayoutEffect(() => {
    if (!messages.length || !scrollRef.current) return;
    const element = scrollRef.current;
    if (!didInitializeScroll.current) {
      // Every normal chat opening starts at the newest loaded message.
      // Do not restore the previous viewport from another visit.
      if (viewportFor(props.viewportMemory, chatID) !== undefined) {
        props.viewportMemory.delete(chatID);
      }
      virtualizer.scrollToIndex(entries.length - 1, { align: 'end' });
      nearBottomRef.current = true;
      didInitializeScroll.current = true;
      previousLastID.current = messages.at(-1)?.id;
      return;
    }

    const pending = prependRef.current;
    if (pending && oldestID !== undefined) {
      prependRef.current = null;
      // Restore before the browser paints (no frame at the wrong place), once more next frame after rows are measured.
      const restore = () => {
        const current = scrollRef.current;
        if (!current) return;
        const anchorIndex = pending.anchorKey === undefined ? -1 : entries.findIndex((entry) => String(entry.key) === pending.anchorKey);
        const anchorStart = anchorIndex >= 0 ? virtualizer.getOffsetForIndex(anchorIndex, 'start')?.[0] : undefined;
        if (anchorStart !== undefined && pending.anchorOffset !== undefined) {
          const spacerTop = current.querySelector<HTMLElement>('.virtual-spacer')?.offsetTop ?? 0;
          current.scrollTop = Math.max(0, spacerTop + anchorStart + pending.anchorOffset);
        } else {
          current.scrollTop = offsetAfterPrepend(pending.scrollTop, pending.scrollHeight, current.scrollHeight);
        }
        nearBottomRef.current = isNearBottom(current.scrollHeight, current.scrollTop, current.clientHeight);
      };
      restore();
      previousLastID.current = messages.at(-1)?.id;
      return;
    }

    if (newerRequestRef.current) {
      newerRequestRef.current = false;
      virtualizer.scrollToIndex(entries.length - 1, { align: 'end' });
      nearBottomRef.current = true;
      previousLastID.current = messages.at(-1)?.id;
      return;
    }

    const lastID = messages.at(-1)?.id;
    if (lastID && previousLastID.current && lastID !== previousLastID.current) {
      const latestMessage = messages.at(-1);
      if (nearBottomRef.current || latestMessage?.isOutgoing) {
        virtualizer.scrollToIndex(entries.length - 1, { align: 'end' });
        setUnseenCount(0);
      } else if (latestMessage?.isOutgoing === false) {
        setUnseenCount((count) => count + 1);
      }
    }
    previousLastID.current = lastID;
  }, [chatID, messages.length, messages.at(-1)?.id, oldestID, page, props.viewportMemory, virtualizer]);

  // A chat opens hidden: the list is pinned to the newest message while rows are measured, and shown only once nothing has
  // moved for a moment, so the person sees a finished chat at the bottom instead of a view that jumps.
  useEffect(() => {
    if (!opening) return;
    if (page && !messages.length) { setOpening(false); return; }
    const element = scrollRef.current;
    if (!messages.length || !element) return;
    const started = Date.now();
    let stopped = false;
    let quiet = 0;
    const pin = () => {
      if (stopped) return;
      virtualizer.scrollToIndex(entries.length - 1, { align: 'end' });
      requestAnimationFrame(() => {
        if (stopped) return;
        element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
        nearBottomRef.current = true;
      });
    };
    const finish = () => { if (stopped) return; pin(); requestAnimationFrame(() => { if (!stopped) setOpening(false); }); };
    const bump = () => { pin(); window.clearTimeout(quiet); quiet = window.setTimeout(finish, Date.now() - started > 2500 ? 0 : 200); };
    // Without ResizeObserver (old engines, test environments) there is nothing to wait for.
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(bump);
    observer?.observe(element);
    const spacer = element.querySelector('.virtual-spacer');
    if (spacer) observer?.observe(spacer);
    if (observer) bump(); else { pin(); setOpening(false); return; }
    const hardStop = window.setTimeout(finish, 3200);
    return () => { stopped = true; observer.disconnect(); window.clearTimeout(quiet); window.clearTimeout(hardStop); };
  }, [opening, messages.length, page, entries.length, virtualizer]);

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

      virtualizer.scrollToIndex(entries.length - 1, {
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
    // Remember the message at the top of the screen and how far below its edge the view is (the way Telegram keeps its place).
    const scroller = scrollRef.current;
    const spacerTop = scroller.querySelector<HTMLElement>('.virtual-spacer')?.offsetTop ?? 0;
    const topRow = virtualizer.getVirtualItems().find((row) => row.end > scroller.scrollTop - spacerTop);
    prependRef.current = {
      scrollTop: scroller.scrollTop,
      scrollHeight: scroller.scrollHeight,
      ...(topRow ? { anchorKey: String(topRow.key), anchorOffset: scroller.scrollTop - spacerTop - topRow.start } : {}),
    };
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
    // Like Telegram: start loading when two screens of history are left above, so it is already there when reached.
    if (element.scrollTop < Math.max(90, element.clientHeight * 2) && page?.hasOlder && !loadingOlder) void loadOlder();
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
    const index = entries.findIndex((entry) =>
      entry.members.some((message) => message.id === messageID)
    );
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

  const loadReactions = useCallback(async (message: Message, refresh = false) => {
    const reactionsForChat = availableReactionsByChatID[chatID] ?? {};
    if (message.isOptimistic || (!refresh && Object.hasOwn(reactionsForChat, message.id))) return;
    try {
      const answer = await api.availableReactions(chatID, message.id);
      setAvailableReactionsByChatID((current) => ({
        ...current,
        [chatID]: {
          ...current[chatID],
          [message.id]: answer,
        },
      }));
    } catch { /* Without an answer the picker says so instead of guessing. */ }
  }, [availableReactionsByChatID, chatID]);

  const handleReaction = async (message: Message, emoji: string, isChosen: boolean) => {
    setComposerError('');
    try {
      await props.onReaction(message.id, emoji, isChosen);
    } catch (error) {
      setComposerError(
        `${error instanceof Error ? error.message : 'Telegram не принял реакцию.'} Запрашиваем актуальный список реакций.`,
      );
      void loadReactions(message, true);
    }
  };

  const handleSend = async (text: string, replyTo?: string, scheduledFor?: string, mentions?: ComposerMention[]) => {
    setComposerError('');
    try {
      const quote = replyTo && replyQuote?.messageID === replyTo ? { text: replyQuote.text, position: replyQuote.position } : undefined;
      // Without a quote the call stays exactly what it always was.
      if (quote) await props.onSend(text, replyTo, scheduledFor, mentions, quote);
      else await props.onSend(text, replyTo, scheduledFor, mentions);
      setReply(undefined);
    } catch (error) {
      setComposerError(error instanceof Error ? error.message : 'Не удалось отправить сообщение.');
      throw error;
    }
  };

  const handleSendMedia: Props['onSendMedia'] = async (file, caption, replyTo, options) => {
    setComposerError('');
    try {
      // `options` carries `asVideoNote`; dropping it sends a plain video.
      await props.onSendMedia(file, caption, replyTo, options);
      setReply(undefined);
    } catch (error) {
      setComposerError(error instanceof Error ? error.message : 'Не удалось отправить файл.');
      throw error;
    }
  };

  const handleSendAlbum = async (
    files: File[],
    caption: string,
    replyTo?: string,
    asFile?: boolean,
  ) => {
    setComposerError('');
    try {
      await props.onSendAlbum(files, caption, replyTo, asFile);
    } catch (error) {
      setComposerError(
        error instanceof Error
          ? error.message
          : 'Не удалось отправить альбом.'
      );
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

  const pinMessage = async (message: Message) => {
    try { await api.pinMessage(chatID, message.id); setComposerError('Сообщение закреплено.'); }
    catch (error) { setComposerError(error instanceof Error ? error.message : 'Telegram не принял закрепление.'); }
  };

  const firstUnreadID = initialUnreadCount.current > 0
    ? messages[Math.max(0, messages.length - initialUnreadCount.current)]?.id
    : undefined;

  const unreadBoundaryRow = firstUnreadID
    ? entries.findIndex((entry) =>
        entry.members.some((message) => message.id === firstUnreadID)
      )
    : -1;

  return (
    <section
      className="chat-workspace"
      data-channel={chat.kind === 'whatsapp' ? 'whatsapp' : undefined}
      ref={sectionRef}
      data-forward-target={chatID}
      data-forward-title={chat.title}
      onPointerDownCapture={() => { activeTimeline = timelineToken.current; }}
      onMouseDownCapture={() => { activeTimeline = timelineToken.current; }}
      onFocusCapture={() => { activeTimeline = timelineToken.current; }}
    >
      <ConversationHeader
        chat={chat}
        catalog={props.catalog}
        details={props.details}
        typing={props.typing}
        actions={props.chatActions}
        onClose={props.onClose}
        onMinimize={props.onMinimize}
        onExport={() => setExportDraft({ selectedIDs: selectedMessages.map((message) => message.id) })}
        onOpenBeside={props.onOpenBeside}
        onMaterials={() => setMaterialsOpen((open) => !open)}
      />

      <PinnedBar chatID={chatID} onOpen={(messageID) => void openQuoted(messageID)} />

      {chat.migratedFromChatID && (
        <div className="migrated-bar" role="note">
          <span>Раньше это была обычная группа — Telegram сменил ей номер. Старая переписка подгружается выше при прокрутке, работа с клиентом перенесена сюда.</span>
          <button type="button" onClick={() => props.chatActions.open(chat.migratedFromChatID!)}>Открыть старый чат</button>
        </div>
      )}

      {materialsOpen && (
        <ChatMaterials
          chatID={chatID}
          title={chat.title}
          canHaveGroups={chat.kind === 'privateChat'}
          onClose={() => setMaterialsOpen(false)}
          onJump={(messageID) => { setMaterialsOpen(false); void openQuoted(messageID); }}
          onOpenChat={(targetID) => props.chatActions.open(targetID)}
        />
      )}

      <div className={`timeline-shell ${selecting ? 'selecting' : ''}`}>
        {opening && (
          <div className="timeline-opening" role="progressbar" aria-label="Открываю чат"><span className="timeline-opening-bar" /><small>Открываю чат…</small></div>
        )}
        <div
          className={`timeline-scroll ${opening ? 'is-opening' : ''}`}
          ref={scrollRef}
          onScroll={() => {
            handleScroll();
            // Only a scroll the user drives counts; the app's own jumps do not.
            if (!userScrolling.current) return;
            const element = scrollRef.current;
            const farFromEnd = element ? element.scrollHeight - element.scrollTop - element.clientHeight > 120 : false;
            setScrollingNow(farFromEnd);
            window.clearTimeout(scrollIdle.current);
            scrollIdle.current = window.setTimeout(() => { setScrollingNow(false); userScrolling.current = false; }, 1400);
          }}
          onWheel={() => { quickOpenUserInteracted.current = true; userScrolling.current = true; }}
          onTouchMove={() => { userScrolling.current = true; }}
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
                const entry = entries[row.index];
                const message = entry.message;
                const previous = row.index > 0
                  ? entries[row.index - 1].members.at(-1)
                  : undefined;
                return (
                  <div
                    key={row.key}
                    data-index={row.index}
                    ref={virtualizer.measureElement}
                    className="virtual-message"
                    style={{ transform: `translateY(${row.start}px)` }}
                  >
                    {row.index === unreadBoundaryRow && <div className="unread-separator" role="separator"><span>Новые сообщения</span></div>}
                    <MessageRow
                      message={message}
                      albumMembers={entry.members}
                      albumCaption={entry.caption}
                      previous={previous}
                      chatAvatarID={chat.id}
                      chatAvatarTitle={chat.title}
                      chatAvatarFileID={chat.avatarFileID}
                      isGroupChat={chat.kind === 'basicGroup' || chat.kind === 'supergroup'}
                      capabilities={capabilities[message.id]}
                      availableReactions={availableReactionsByChatID[chatID]?.[message.id] ?? []}
                      isSelected={entry.members.every((member) => selectedIDs.has(member.id))}
                      selecting={selecting}
                      onSelectPress={(shift) => pressSelect(entry.members.map((member) => member.id), shift)}
                      onSelectEnter={() => enterSelect(entry.members.map((member) => member.id))}
                      isEditing={editing?.id === message.id}
                      onReply={() => { setReply(message); setReplyQuote(undefined); }}
                      onOpenQuoted={() => void openQuoted(message.replyToMessageID)}
                      onReaction={(emoji, chosen) => void handleReaction(message, emoji, chosen)}
                      onLoadCapabilities={() => void loadCapabilities(message)}
                      onLoadReactions={() => void loadReactions(message)}
                      onStartEdit={() => setEditing(message)}
                      onCancelEdit={() => setEditing(undefined)}
                      onSubmitEdit={(text) => void submitEdit(message, text)}
                      onDelete={() => deleteFrom(message, entry.members)}
                      onRetry={() => void props.onRetry(message.id)}
                      onPin={() => void pinMessage(message)}
                      onToggleSelect={() => toggleSelected(entry.members.map((member) => member.id))}
                      onForward={() => forwardFrom(message, entry.members)}
                      onDragArm={(event) => armMessageDrag(event, () => dragPayloadFor(message, entry.members))}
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
        <QuoteSelection
          container={scrollRef}
          messages={messages}
          disabled={selecting}
          onQuote={(message, quote) => {
            setReply(message);
            setReplyQuote(quote);
            requestAnimationFrame(() => sectionRef.current?.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus());
          }}
        />
        {selecting && (
          <SelectionToolbar
            selected={selectedMessages}
            canSelectMore={selectedMessages.length < selectableCount}
            onClear={clearSelection}
            onSelectAll={() => setSelectedIDs(new Set(messages.filter(isSelectable).map((message) => message.id)))}
            onReply={replyToSelected}
            onCopy={copySelected}
            onForward={() => openForward(selectedIDs)}
            onDownload={downloadSelected}
            onTask={() => setTaskDraft(selectedMessages)}
            onAiProject={() => setAiTaskDraft(selectedMessages)}
            onNote={() => void noteSelected()}
            onPin={() => { const [only] = selectedMessages; if (only) { void pinMessage(only); clearSelection(); } }}
            onDelete={() => setDeleteDraft(selectedMessages)}
            onExport={() => setExportDraft({ selectedIDs: selectedMessages.map((message) => message.id) })}
            onDragHandle={(event) => armMessageDrag(event, () => ({ fromChatID: chatID, fromTitle: chat.title, messages: selectedMessages }), 'move')}
          />
        )}
        {messages.length > 0 && (
          <button className={`jump-bottom ${scrollingNow || unseenCount > 0 ? 'visible' : ''}`} aria-label="Перейти в конец диалога" title="Перейти в конец диалога" onClick={() => { virtualizer.scrollToIndex(entries.length - 1, { align: 'end' }); setUnseenCount(0); }}>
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
        {notice && !selecting && (
          <div className="forward-notice" role="status">
            <span>{notice.text}</span>
            {notice.action && (
              <button type="button" onClick={() => { notice.action!.run(); setNotice(undefined); }}>{notice.action.label}</button>
            )}
            <button type="button" className="forward-notice-close" aria-label="Скрыть" onClick={() => setNotice(undefined)}><X size={13} /></button>
          </div>
        )}
      </div>
      {forwardDraft && (
        <ForwardDialog
          sourceChat={chat}
          messages={forwardDraft}
          chatChoices={props.chatChoices ?? []}
          onClose={() => setForwardDraft(undefined)}
          onForwarded={(destinations) => {
            const forwarded = forwardDraft;
            setForwardDraft(undefined);
            setSelectedIDs((current) => (forwarded.some((message) => current.has(message.id)) ? new Set() : current));
            const single = destinations.length === 1 ? destinations[0] : undefined;
            const open = props.onOpenChat;
            setNotice({
              text: single ? `Переслано в «${single.title}»` : `Переслано в ${chatsLabel(destinations.length)}: ${destinations.map((item) => item.title).join(', ')}`,
              action: single && open ? { label: 'Открыть чат', run: () => open(single.id) } : undefined,
            });
          }}
        />
      )}
      {deleteDraft && (
        <DeleteMessagesDialog
          chatID={chatID}
          chatTitle={chat.title}
          isGroup={chat.kind === 'basicGroup' || chat.kind === 'supergroup' || chat.kind === 'channel'}
          messages={deleteDraft}
          onClose={() => setDeleteDraft(undefined)}
          onDeleted={(count) => {
            const gone = new Set(deleteDraft.map((message) => message.id));
            setDeleteDraft(undefined);
            setSelectedIDs((current) => new Set([...current].filter((id) => !gone.has(id))));
            setNotice({ text: `Удалено: ${messagesCount(count)}` });
          }}
        />
      )}
      {exportDraft && (
        <ExportHistoryDialog
          chatID={chatID}
          chatTitle={chat.title}
          selectedIDs={exportDraft.selectedIDs}
          onClose={() => setExportDraft(undefined)}
        />
      )}
      {aiTaskDraft && (
        <TaskFromMessagesAiProject chat={chat} catalogFolders={props.catalog.folders} messages={aiTaskDraft} onClose={() => { setAiTaskDraft(undefined); clearSelection(); }} />
      )}
      {taskDraft && (
        <TaskFromMessagesDialog
          chatID={chatID}
          chatTitle={chat.title}
          messages={taskDraft}
          onClose={() => setTaskDraft(undefined)}
          onCreated={(task) => {
            setTaskDraft(undefined);
            clearSelection();
            setNotice({ text: `Задача создана: ${task.title}` });
          }}
        />
      )}

      <MessageComposer
        key={chat.id}
        chat={chat}
        chatChoices={props.chatChoices ?? []}
        primaryMeetURL={props.primaryMeetURL ?? ''}
        reply={reply}
        replyQuote={replyQuote?.messageID === reply?.id ? replyQuote?.text : undefined}
        canSend={props.details?.canSendMessages !== false}
        bot={bot}
        replyKeyboard={replyKeyboard && replyKeyboard.id !== hiddenKeyboardID ? replyKeyboard : undefined}
        onHideKeyboard={() => setHiddenKeyboardID(replyKeyboard?.id)}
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
        onSendAlbum={handleSendAlbum}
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
  albumMembers?: Message[];
  albumCaption?: string;
  previous?: Message;
  chatAvatarID: string;
  chatAvatarTitle: string;
  chatAvatarFileID?: string;
  isGroupChat: boolean;
  capabilities?: MessageCapabilities;
  availableReactions: ReactionOption[];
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
  selecting: boolean;
  /** Press on the message while selecting, or on its check circle; `shift` extends the range. */
  onSelectPress: (shift: boolean) => void;
  onSelectEnter: () => void;
  onForward: () => void;
  /** A press that may become a drag to another chat. */
  onDragArm: (event: React.PointerEvent<HTMLElement>) => void;
  onPreview: (url: string, name: string) => void;
  resolveQuoted: (id: string) => Message | undefined;
}) {
  const { message, previous } = props;
  const isAlbum = (props.albumMembers?.length ?? 0) > 1;
  const displayText = isAlbum
    ? (props.albumCaption ?? '')
    : message.text;
  const menu = useAnchoredMenu();
  const picker = useAnchoredMenu();
  const people = usePeople();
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
      className={`message-row ${message.isOutgoing ? 'outgoing' : ''} ${failed ? 'failed' : ''} ${continues ? 'continues' : ''} ${props.isSelected ? 'selected' : ''} ${message.mentionsMe ? 'mentions-me' : ''}`}
      onContextMenu={openMenu}
      onMouseDown={(event) => {
        if (!props.selecting || event.button !== 0) return;
        event.preventDefault();
        props.onSelectPress(event.shiftKey);
      }}
      onMouseEnter={(event) => { if (event.buttons === 1) props.onSelectEnter(); }}
      onPointerDown={(event) => { if (!props.selecting && !props.isEditing) props.onDragArm(event); }}
      onClickCapture={(event) => {
        // While selecting, a click selects: links, media and buttons inside wait.
        if (!props.selecting) return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {!message.isOptimistic && (
        <button
          type="button"
          className={`message-select-check ${props.isSelected ? 'checked' : ''}`}
          aria-label={props.isSelected ? 'Снять выделение' : 'Выделить сообщение'}
          aria-pressed={props.isSelected}
          title={props.selecting ? 'Shift — выделить диапазон, можно протянуть' : 'Выделить — затем можно протянуть по другим'}
          onMouseDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            props.onSelectPress(event.shiftKey);
          }}
          // Touch: the synthesized mouse events are unreliable here, so a tap selects directly.
          onTouchEnd={(event) => {
            event.preventDefault();
            event.stopPropagation();
            props.onSelectPress(false);
          }}
        >
          {props.isSelected && <Check size={12} strokeWidth={3} />}
        </button>
      )}
      {!message.isOutgoing && (
        continues ? (
          <span className="message-avatar" aria-hidden />
        ) : (
          props.isGroupChat && message.senderUserID ? (
            <button
              type="button"
              className="message-avatar-button"
              title={`Написать лично: ${message.senderName || 'участник'}`}
              onClick={() => void people.openPerson({ userID: message.senderUserID, name: message.senderName })}
            >
              <ChatAvatar
                id={message.senderID || props.chatAvatarID}
                title={message.senderName || props.chatAvatarTitle}
                className="message-avatar"
              />
            </button>
          ) : (
            <ChatAvatar
              id={message.senderID || props.chatAvatarID}
              title={message.senderName || props.chatAvatarTitle}
              fileID={props.isGroupChat ? undefined : props.chatAvatarFileID}
              className="message-avatar"
            />
          )
        )
      )}
      <div className="message-content-wrap">
        {!message.isOutgoing && !continues && props.isGroupChat && (
          message.senderUserID ? (
            <button
              type="button"
              className="message-sender message-sender-button"
              title="Открыть личный чат"
              onClick={() => void people.openPerson({ userID: message.senderUserID, name: message.senderName })}
            >
              {message.senderName || 'Участник'}
            </button>
          ) : (
            <span className="message-sender">{message.senderName || 'Участник'}</span>
          )
        )}
        <div className={`message-bubble ${message.isOutgoing ? 'outgoing' : ''} ${isRoundVideoMessage(message) ? 'video-note-bubble' : ''}`}>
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
          {isAlbum && props.albumMembers ? (
            <AlbumMediaGrid
              members={props.albumMembers}
              onPreview={props.onPreview}
            />
          ) : (
            message.media && (
              <MessageMedia message={message} onPreview={props.onPreview} />
            )
          )}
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
            displayText && (
              <MessageText
                text={displayText}
                mentions={isAlbum ? undefined : message.mentions}
                chatID={message.chatID}
              />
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
                onClick={() => props.onReaction(reaction.value ?? reaction.key, reaction.isChosen)}
              >
                {reaction.key}<span>{reaction.count}</span>
              </button>
            ))}
          </div>
        )}

        {message.replyMarkup?.kind === 'inline' && !message.isOptimistic && (
          <InlineKeyboard message={message} markup={message.replyMarkup} />
        )}

        {!message.isOptimistic && (
          <div className={`message-tools ${isRoundVideoMessage(message) ? 'video-note-tools' : ''}`}>
            {!isRoundVideoMessage(message) && (
              <>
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
              </>
            )}
            {!message.serviceText && (
              <button type="button" aria-label="Переслать" title="Переслать" onClick={props.onForward}>
                <Forward size={14} />
              </button>
            )}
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
            ) : props.availableReactions.map((reaction) => {
              const chosen = message.reactions.some((existing) =>
                reactionIdentity(existing.value ?? existing.key) === reactionIdentity(reaction.value)
                && existing.isChosen
              );
              return (
                <button
                  key={reaction.value}
                  className={chosen ? 'chosen' : ''}
                  onClick={() => { props.onReaction(reaction.value, chosen); picker.close(); }}
                >
                  {reaction.emoji}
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
            <MenuItem label="Переслать…" icon={<Forward size={13} />} onClick={() => { props.onForward(); menu.close(); }} />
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

function reactionIdentity(value: string): string {
  return value.replaceAll('\uFE0F', '');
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


function AlbumMediaGrid({
  members,
  onPreview,
}: {
  members: Message[];
  onPreview: (url: string, name: string) => void;
}) {
  return (
    <div
      className={`album-grid count-${members.length} ${
        members.length >= 6 ? 'many' : ''
      }`}
      aria-label={`Альбом: ${members.length} вложений`}
    >
      {members.map((message, index) => {
        const media = message.media;
        const url = media?.fileID ? api.mediaURL(media.fileID) : undefined;
        const fullURL = media?.fullFileID ? api.mediaURL(media.fullFileID) : url;
        const name = media?.name || `Фото ${index + 1}`;

        if (!url) {
          return (
            <div
              className="album-tile album-loading"
              key={message.id}
              data-message-id={message.id}
            >
              Загружается…
            </div>
          );
        }

        if (media?.kind === 'video') {
          return (
            <div
              className="album-tile"
              key={message.id}
              data-message-id={message.id}
            >
              <video src={url} controls preload="metadata" />
            </div>
          );
        }

        return (
          <button
            className="album-tile"
            type="button"
            key={message.id}
            data-message-id={message.id}
            aria-label={`Открыть фото ${index + 1}`}
            onClick={() => onPreview(fullURL ?? url, name)}
          >
            <img src={url} alt={`Фото ${index + 1}`} loading="lazy" />
          </button>
        );
      })}
    </div>
  );
}

function isRoundVideoMessage(message: Message): boolean {
  // Only a real Telegram `messageVideoNote` is round. File names prove
  // nothing: an ordinary video must stay an ordinary video.
  return message.media?.kind === 'videoNote';
}

const isDevelopment = process.env.NODE_ENV !== 'production';

const mediaErrorNames: Record<number, string> = {
  1: 'MEDIA_ERR_ABORTED',
  2: 'MEDIA_ERR_NETWORK',
  3: 'MEDIA_ERR_DECODE',
  4: 'MEDIA_ERR_SRC_NOT_SUPPORTED',
};

/** Development-only: why a round video refused to play. */
function reportVideoNoteFailure(video: HTMLVideoElement, stage: string, reason?: unknown) {
  if (!isDevelopment) return;
  const mediaError = video.error;
  console.warn('[video-note] playback failed', {
    stage,
    reason: reason instanceof Error || reason instanceof DOMException ? `${reason.name}: ${reason.message}` : reason,
    mediaError: mediaError ? `${mediaErrorNames[mediaError.code] ?? mediaError.code} ${mediaError.message}` : null,
    src: video.currentSrc || video.src,
    networkState: video.networkState,
    readyState: video.readyState,
    duration: video.duration,
    canPlayMP4: video.canPlayType('video/mp4; codecs="avc1.4D401E, mp4a.40.2"'),
  });
}

function RoundVideoNote({
  url,
  title,
  fallbackDuration,
}: {
  url: string;
  title: string;
  /** Telegram's duration, used while the element does not know its own. */
  fallbackDuration?: number;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;

    const sync = () => {
      const duration =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : fallbackDuration && fallbackDuration > 0
            ? fallbackDuration
            : 0;

      const nextProgress =
        duration > 0
          ? Math.min(1, Math.max(0, video.currentTime / duration))
          : 0;

      setProgress(nextProgress);
      setPlaying(!video.paused && !video.ended);
    };

    sync();

    const handleError = () => {
      setFailed(true);
      reportVideoNoteFailure(video, 'error-event');
    };

    const events = [
      'loadedmetadata',
      'durationchange',
      'timeupdate',
      'play',
      'pause',
      'ended',
      'seeking',
      'seeked',
    ] as const;

    for (const eventName of events) {
      video.addEventListener(eventName, sync);
    }
    video.addEventListener('error', handleError);

    return () => {
      for (const eventName of events) {
        video.removeEventListener(eventName, sync);
      }
      video.removeEventListener('error', handleError);
    };
  }, [fallbackDuration]);

  const togglePlayback = () => {
    const video = videoRef.current;
    if (!video) return;

    if (video.paused || video.ended) {
      if (video.ended) {
        video.currentTime = 0;
      }

      void video.play().then(
        () => setFailed(false),
        (reason: unknown) => {
          setPlaying(false);
          // A pause() that interrupts play() is not a failure.
          if (reason instanceof DOMException && reason.name === 'AbortError') return;
          setFailed(true);
          reportVideoNoteFailure(video, 'play()', reason);
        },
      );
    } else {
      video.pause();
    }
  };

  return (
    <button
      type="button"
      className={`video-note-player ${playing ? 'playing' : ''} ${failed ? 'failed' : ''}`}
      onClick={togglePlayback}
      aria-label={playing ? 'Пауза видеосообщения' : 'Воспроизвести видеосообщение'}
      title={failed ? 'Видео не удалось воспроизвести' : title}
      data-playback-failed={failed || undefined}
    >
      <svg
        className="video-note-ring"
        viewBox="0 0 100 100"
        aria-hidden="true"
      >
        <circle
          className="video-note-ring-track"
          cx="50"
          cy="50"
          r="48"
          pathLength="100"
        />
        <circle
          className="video-note-ring-progress"
          cx="50"
          cy="50"
          r="48"
          pathLength="100"
          strokeDasharray="100"
          strokeDashoffset={100 - progress * 100}
        />
      </svg>

      <video
        ref={videoRef}
        className="message-video video-note-video"
        src={url}
        playsInline
        preload="metadata"
        aria-label={title}
      />

      {!playing && (
        <span className="video-note-play-indicator" aria-hidden="true">
          ▶
        </span>
      )}
    </button>
  );
}


function voiceClock(seconds: number): string {
  const safe = Number.isFinite(seconds)
    ? Math.max(0, Math.floor(seconds))
    : 0;

  const minutes = Math.floor(safe / 60);
  const remainder = safe % 60;

  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

function stableVoiceFallback(
  key: string,
  count: number,
): number[] {
  let state = 2166136261;

  for (let index = 0; index < key.length; index += 1) {
    state ^= key.charCodeAt(index);
    state = Math.imul(state, 16777619);
  }

  return Array.from(
    { length: count },
    (_, index) => {
      state ^= index + 0x9e3779b9;
      state = Math.imul(state ^ (state >>> 16), 2246822507);
      state ^= state >>> 13;

      const random = (state >>> 0) / 0xffffffff;
      const envelope =
        0.68 +
        Math.sin((index / Math.max(1, count - 1)) * Math.PI) * 0.32;

      return Math.min(
        1,
        Math.max(0.16, (0.22 + random * 0.7) * envelope),
      );
    },
  );
}

function voiceBars(
  waveform: number[] | undefined,
  fallbackKey: string,
  count = 54,
): number[] {
  const source = waveform
    ?.filter((value) => Number.isFinite(value))
    .map((value) => Math.min(31, Math.max(0, value)));

  if (!source?.length) {
    return stableVoiceFallback(fallbackKey, count);
  }

  if (source.length === 1) {
    const value = 0.18 + (source[0] / 31) * 0.82;
    return Array.from({ length: count }, () => value);
  }

  return Array.from(
    { length: count },
    (_, index) => {
      const position =
        (index / Math.max(1, count - 1)) *
        (source.length - 1);

      const left = Math.floor(position);
      const right = Math.min(
        source.length - 1,
        Math.ceil(position),
      );

      const fraction = position - left;

      const sample =
        source[left] * (1 - fraction) +
        source[right] * fraction;

      return 0.16 + (sample / 31) * 0.84;
    },
  );
}

/** `Голосовое 2026-11-25 09-41.ogg`: Telegram voice notes are Ogg/Opus unless the file says otherwise. */
function voiceFileName(message: Message): string {
  const mime = message.media?.mimeType?.toLowerCase() ?? '';
  const extension = mime.includes('mpeg') || mime.includes('mp3') ? 'mp3'
    : mime.includes('mp4') || mime.includes('aac') || mime.includes('m4a') ? 'm4a'
    : mime.includes('wav') ? 'wav' : 'ogg';
  const raw = message.date;
  const date = new Date(typeof raw === 'number' && raw < 1e12 ? raw * 1000 : raw);
  const stamp = Number.isNaN(date.valueOf()) ? String(message.id) : [
    date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0'),
  ].join('-') + ' ' + `${String(date.getHours()).padStart(2, '0')}-${String(date.getMinutes()).padStart(2, '0')}`;
  return `Голосовое ${stamp}.${extension}`;
}

function VoiceMessagePlayer({
  message,
  url,
}: {
  message: Message;
  url: string;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);

  const media = message.media;

  const fallbackDuration =
    media?.duration && media.duration > 0
      ? media.duration
      : 0;

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(fallbackDuration);
  const [playbackError, setPlaybackError] = useState('');

  const bars = useMemo(
    () =>
      voiceBars(
        media?.waveform,
        `${message.chatID}:${message.id}`,
      ),
    [media?.waveform, message.chatID, message.id],
  );

  const resolvedDuration =
    duration > 0
      ? duration
      : fallbackDuration;

  const progress =
    resolvedDuration > 0
      ? Math.min(
          1,
          Math.max(0, currentTime / resolvedDuration),
        )
      : 0;

  const headIndex =
    progress > 0
      ? Math.min(
          bars.length - 1,
          Math.floor(progress * bars.length),
        )
      : -1;

  const syncFromAudio = () => {
    const audio = audioRef.current;

    if (!audio) return;

    const nextDuration =
      Number.isFinite(audio.duration) &&
      audio.duration > 0
        ? audio.duration
        : fallbackDuration;

    setCurrentTime(
      Number.isFinite(audio.currentTime)
        ? audio.currentTime
        : 0,
    );

    if (nextDuration > 0) {
      setDuration(nextDuration);
    }
  };

  const togglePlayback = () => {
    const audio = audioRef.current;

    if (!audio) return;

    setPlaybackError('');

    if (audio.paused || audio.ended) {
      if (audio.ended) {
        audio.currentTime = 0;
      }

      void audio.play().catch((reason) => {
        console.warn(
          'Voice message playback failed:',
          reason,
        );

        setPlaying(false);
        setPlaybackError(
          'Не удалось воспроизвести голосовое.',
        );
      });

      return;
    }

    audio.pause();
  };

  const seek = (
    event: {
      currentTarget: HTMLButtonElement;
      clientX: number;
    },
  ) => {
    const audio = audioRef.current;

    if (!audio) return;

    const bounds =
      event.currentTarget.getBoundingClientRect();

    if (bounds.width <= 0) return;

    const ratio = Math.min(
      1,
      Math.max(
        0,
        (event.clientX - bounds.left) / bounds.width,
      ),
    );

    const actualDuration =
      Number.isFinite(audio.duration) &&
      audio.duration > 0
        ? audio.duration
        : resolvedDuration;

    if (actualDuration <= 0) return;

    audio.currentTime = ratio * actualDuration;
    setCurrentTime(audio.currentTime);
  };

  return (
    <div
      className={`voice-message-player ${
        playing ? 'playing' : ''
      }`}
    >
      <button
        type="button"
        className="voice-play-button"
        onClick={togglePlayback}
        aria-label={
          playing
            ? 'Пауза голосового сообщения'
            : 'Воспроизвести голосовое сообщение'
        }
        aria-pressed={playing}
      >
        {playing ? (
          <Pause size={17} fill="currentColor" />
        ) : (
          <Play size={18} fill="currentColor" />
        )}
      </button>

      <div className="voice-message-main">
        <button
          type="button"
          className="voice-waveform"
          onClick={seek}
          aria-label="Перемотать голосовое сообщение"
          title="Нажмите на волну, чтобы перемотать"
        >
          {bars.map((level, index) => {
            const played =
              headIndex >= 0 &&
              index <= headIndex;

            const live =
              playing &&
              headIndex >= 0 &&
              Math.abs(index - headIndex) <= 2;

            return (
              <span
                key={index}
                className={`voice-wave-bar ${
                  played ? 'played' : ''
                } ${live ? 'live' : ''}`}
                style={{
                  height: `${Math.round(level * 100)}%`,
                  animationDelay: `${-(index % 5) * 0.055}s`,
                }}
              />
            );
          })}
        </button>

        <div className="voice-time-row">
          <span>{voiceClock(currentTime)}</span>
          <span>{voiceClock(resolvedDuration)}</span>
        </div>

        {playbackError && (
          <span
            className="voice-playback-error"
            role="alert"
          >
            {playbackError}
          </span>
        )}
        <Transcript message={message} />
      </div>

        <a
          className="voice-download"
          href={url}
          download={voiceFileName(message)}
          rel="noopener"
          aria-label="Скачать голосовое сообщение аудиофайлом"
          title="Скачать аудиофайлом"
          onClick={(event) => event.stopPropagation()}
        >
          <Download size={15} />
        </a>

      <audio
        ref={audioRef}
        className="voice-audio-native"
        src={url}
        preload="metadata"
        onLoadedMetadata={syncFromAudio}
        onDurationChange={syncFromAudio}
        onTimeUpdate={syncFromAudio}
        onSeeking={syncFromAudio}
        onSeeked={syncFromAudio}
        onCanPlay={() => setPlaybackError('')}
        onPlay={() => {
          setPlaying(true);
          setPlaybackError('');
        }}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          syncFromAudio();
        }}
      />
    </div>
  );
}

/**
 * A video in its own proportions. Telegram's numbers are used up front; once
 * the file itself reports its frame (videos sent without geometry arrive as
 * 0×0) on play, that wins, so a portrait clip is never squeezed into a
 * 16:9 box.
 */
function MessageVideo({ url, width, height }: { url: string; width?: number; height?: number }) {
  const [frame, setFrame] = useState<{ width: number; height: number }>();
  const ratio = frame ?? (width && height ? { width, height } : undefined);
  const portrait = ratio ? ratio.height > ratio.width : false;
  return (
    <video
      className={`message-video ${portrait ? 'portrait' : ''}`}
      src={url}
      controls
      playsInline
      // Not "metadata": that would fetch every video in the history at once.
      preload="none"
      style={{ aspectRatio: ratio ? `${ratio.width}/${ratio.height}` : '16/9' }}
      onLoadedMetadata={(event) => {
        const { videoWidth, videoHeight } = event.currentTarget;
        if (videoWidth > 0 && videoHeight > 0) setFrame({ width: videoWidth, height: videoHeight });
      }}
    />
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
        onClick={() => onPreview(media.fullFileID ? api.mediaURL(media.fullFileID) : url, media.name || 'Фото')}
        onContextMenu={(event) => event.stopPropagation()}
        style={{ aspectRatio: media.width && media.height ? `${media.width}/${media.height}` : '4/3' }}
      >
        <img src={url} alt="Фото из переписки" loading="lazy" />
      </button>
    );
  }
  if (isRoundVideoMessage(message)) {
    return (
      <>
        <RoundVideoNote
          url={url}
          title={media.name || 'Видеосообщение'}
          fallbackDuration={media.duration}
        />
        <Transcript message={message} />
      </>
    );
  }

  if (media.kind === 'video') {
    return <MessageVideo url={url} width={media.width} height={media.height} />;
  }
  if (media.kind === 'voice') {
    return (
      <VoiceMessagePlayer
        message={message}
        url={url}
      />
    );
  }
  if (media.mimeType?.toLowerCase().startsWith('audio/')) {
    // An audio file: playable in place, with the file card for saving it.
    return (
      <div className="audio-file">
        <audio controls preload="none" src={url} aria-label={media.name || 'Аудио'} />
        <DocumentAttachment fileID={media.fileID} name={media.name} mimeType={media.mimeType} size={media.size} />
      </div>
    );
  }
  return <DocumentAttachment fileID={media.fileID} name={media.name} mimeType={media.mimeType} size={media.size} />;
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

/** Several photos as one tall picture: the clipboard holds a single image. */
async function collagePNG(pngs: Blob[]): Promise<Blob> {
  const bitmaps = await Promise.all(pngs.map((blob) => createImageBitmap(blob)));
  const width = Math.min(1600, Math.max(...bitmaps.map((bitmap) => bitmap.width)));
  const gap = 8;
  const heights = bitmaps.map((bitmap) => Math.round(bitmap.height * Math.min(1, width / bitmap.width)));
  const widths = bitmaps.map((bitmap) => Math.round(bitmap.width * Math.min(1, width / bitmap.width)));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = heights.reduce((sum, h) => sum + h, 0) + gap * (bitmaps.length - 1);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('canvas');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  let y = 0;
  bitmaps.forEach((bitmap, index) => {
    context.drawImage(bitmap, Math.round((width - widths[index]) / 2), y, widths[index], heights[index]);
    y += heights[index] + gap;
    bitmap.close();
  });
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('png'))), 'image/png'));
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
}

/**
 * Rich copy without the async Clipboard API, which browsers hide on plain
 * http pages (a phone on the LAN). Selecting rendered HTML and copying it
 * carries text and pictures alike.
 */
function copyRichFallback(html: string): boolean {
  const holder = document.createElement('div');
  holder.contentEditable = 'true';
  holder.style.cssText = 'position:fixed;left:0;top:0;opacity:0;pointer-events:none;white-space:pre-wrap;';
  holder.innerHTML = html;
  document.body.appendChild(holder);
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(holder);
  selection?.removeAllRanges();
  selection?.addRange(range);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  selection?.removeAllRanges();
  holder.remove();
  return ok;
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

function useFileThumb(file: File): string | undefined {
  const [thumb, setThumb] = useState<string>();
  useEffect(() => {
    if (!file.type.startsWith('image/') || typeof URL.createObjectURL !== 'function') return;
    const url = URL.createObjectURL(file);
    setThumb(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return thumb;
}

function fileSizeLabel(file: File): string {
  return file.size >= 1024 * 1024
    ? `${(file.size / 1024 / 1024).toFixed(1)} МБ`
    : `${Math.max(1, Math.round(file.size / 1024))} КБ`;
}

/** One staged file in the composer strip: thumbnail, name, remove. */
function AttachmentDraft({ file, index, total, busy, onRemove, onOpen }: {
  file: File;
  index: number;
  total: number;
  busy: boolean;
  onRemove: () => void;
  onOpen: () => void;
}) {
  const thumb = useFileThumb(file);
  return (
    <div className={`attachment-draft ${thumb ? 'with-thumb' : ''}`}>
      {total > 1 && <span className="attachment-draft-order">{index + 1}</span>}
      <button type="button" className="attachment-draft-icon" aria-label={`Открыть ${file.name}`} onClick={onOpen} disabled={busy || total < 2}>
        {thumb
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={thumb} alt="" draggable={false} />
          : file.type.startsWith('video/') ? '🎬' : file.type.startsWith('audio/') ? '🎵' : '📎'}
      </button>
      <span className="attachment-draft-info">
        <strong>{file.name}</strong>
        <small>{fileSizeLabel(file)}</small>
      </span>
      <button type="button" onClick={onRemove} disabled={busy} aria-label={`Убрать ${file.name}`} title="Убрать вложение">
        <X size={14} />
      </button>
    </div>
  );
}

function ArrangeTile({ file, index, last, over, dragging, onMove, onRemove, onDragStart, onDragEnter, onDragEnd }: {
  file: File;
  index: number;
  last: boolean;
  over: boolean;
  dragging: boolean;
  onMove: (to: number) => void;
  onRemove: () => void;
  onDragStart: () => void;
  onDragEnter: () => void;
  onDragEnd: () => void;
}) {
  const thumb = useFileThumb(file);
  return (
    <div
      className={`arrange-tile ${dragging ? 'dragging' : ''} ${over ? 'over' : ''}`}
      draggable
      onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(index)); onDragStart(); }}
      onDragEnter={onDragEnter}
      onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; }}
      onDrop={(event) => { event.preventDefault(); onDragEnd(); }}
      onDragEnd={onDragEnd}
    >
      <span className="arrange-number">{index + 1}</span>
      <button type="button" className="arrange-remove" onClick={onRemove} aria-label={`Убрать ${file.name}`} title="Убрать">
        <X size={14} />
      </button>
      <div className="arrange-thumb">
        {thumb
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={thumb} alt={file.name} draggable={false} />
          : <span>{file.type.startsWith('video/') ? '🎬' : '📎'}</span>}
      </div>
      <div className="arrange-meta">
        <strong title={file.name}>{file.name}</strong>
        <small>{fileSizeLabel(file)}</small>
      </div>
      <div className="arrange-arrows">
        <button type="button" disabled={index === 0} onClick={() => onMove(index - 1)} aria-label={`Сдвинуть ${file.name} раньше`}>‹</button>
        <button type="button" disabled={last} onClick={() => onMove(index + 1)} aria-label={`Сдвинуть ${file.name} позже`}>›</button>
      </div>
    </div>
  );
}

/** A window to lay the staged files out by mouse: drag tiles into the order they will be sent in. */
function AttachmentArrangeDialog({ files, onMove, onRemove, onClose }: {
  files: File[];
  onMove: (from: number, to: number) => void;
  onRemove: (file: File) => void;
  onClose: () => void;
}) {
  const [from, setFrom] = useState<number>();
  const [over, setOver] = useState<number>();
  // While dragging, the tile follows the cursor: each time it enters a slot it moves there.
  const enter = (index: number) => {
    setOver(index);
    if (from !== undefined && from !== index) { onMove(from, index); setFrom(index); }
  };
  const end = () => { setFrom(undefined); setOver(undefined); };

  return (
    <div
      className="arrange-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Порядок вложений"
      onClick={onClose}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.nativeEvent.stopImmediatePropagation(); onClose(); } }}
    >
      <div className="arrange-window" onClick={(event) => event.stopPropagation()}>
        <header>
          <div>
            <h3>Порядок вложений</h3>
            <p>Перетащите фото мышкой — в таком порядке они уйдут. Первое — в начале альбома.</p>
          </div>
          <button type="button" className="arrange-close" onClick={onClose} aria-label="Закрыть"><X size={17} /></button>
        </header>
        <div className="arrange-grid">
          {files.map((file, index) => (
            <ArrangeTile
              key={`${file.name}-${file.size}-${file.lastModified}`}
              file={file}
              index={index}
              last={index === files.length - 1}
              over={over === index && from !== undefined}
              dragging={from === index}
              onMove={(to) => onMove(index, to)}
              onRemove={() => onRemove(file)}
              onDragStart={() => setFrom(index)}
              onDragEnter={() => enter(index)}
              onDragEnd={end}
            />
          ))}
        </div>
        <footer>
          <span>{files.length} {files.length === 1 ? 'файл' : 'файлов'}</span>
          <button type="button" autoFocus className="arrange-done" onClick={onClose}>Готово</button>
        </footer>
      </div>
    </div>
  );
}

function MessageComposer({ chat, chatChoices, primaryMeetURL, reply, replyQuote, canSend, bot, replyKeyboard, onHideKeyboard, onCancelReply, onSend, onSendToChat, onSendMedia, onSendAlbum, onSaveMeetingLink }: {
  chat: Chat;
  chatChoices: Chat[];
  primaryMeetURL: string;
  reply?: Message;
  /** The quoted part of `reply`, when one was chosen. */
  replyQuote?: string;
  canSend: boolean;
  bot?: BotInfo;
  replyKeyboard?: { id: string; markup: ReplyMarkup };
  onHideKeyboard: () => void;
  onCancelReply: () => void;
  onSend: (text: string, replyTo?: string, scheduledFor?: string, mentions?: ComposerMention[]) => Promise<void>;
  onSendToChat: (chatID: string, text: string, replyTo?: string, scheduledFor?: string) => Promise<void>;
  onSendMedia: (
    file: File,
    caption: string,
    replyTo?: string,
    options?: {
      asVideoNote?: boolean;
      asFile?: boolean;
      asVoice?: boolean;
      duration?: number;
    },
  ) => Promise<void>;
  onSendAlbum: (files: File[], caption: string, replyTo?: string, asFile?: boolean) => Promise<void>;
  onSaveMeetingLink: (url: string) => Promise<void>;
}) {
  const [text, setText] = useState(chat.draftText ?? '');
  const [busy, setBusy] = useState(false);

  const draftTimer = useRef<number | undefined>(undefined);

  const serverDraft = useRef({
    text: chat.draftText ?? '',
    replyTo: chat.draftReplyToMessageID,
  });

  const liveDraft = useRef({
    text: chat.draftText ?? '',
    replyTo: reply?.id,
  });
  const [meetingOpen, setMeetingOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduledFor, setScheduledFor] = useState('');
  const [scheduleError, setScheduleError] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiTheme, setEmojiTheme] = useState<Theme>(Theme.DARK);
  const [recorderKind, setRecorderKind] = useState<'audio' | 'video'>();
  const [attachments, setAttachments] = useState<File[]>([]);
  const [arranging, setArranging] = useState(false);
  /** Photos and videos as documents: no recompression by Telegram. */
  const [asFile, setAsFile] = useState(false);
  useEffect(() => { if (attachments.length === 0) setAsFile(false); }, [attachments.length]);
  const hasMedia = attachments.some((file) => file.type.startsWith('image/') || file.type.startsWith('video/'));
  const fileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const canSubmit = (text.trim().length > 0 || attachments.length > 0) && canSend && !busy;
  const people = usePeople();
  const isGroupChat = chat.kind === 'basicGroup' || chat.kind === 'supergroup';
  /** Name-mentions of people without a @username, placed in the text at send time. */
  const [pendingMentions, setPendingMentions] = useState<PendingMention[]>([]);
  const [mentionQuery, setMentionQuery] = useState<{ start: number; query: string }>();
  const [mentionIndex, setMentionIndex] = useState(0);
  const [participants, setParticipants] = useState<ChatParticipant[]>([]);
  const suggestions = mentionQuery ? matchParticipants(participants, mentionQuery.query, people.me?.userID) : [];

  const loadParticipants = useCallback(() => {
    if (!isGroupChat) return;
    void loadChatParticipants(chat.id).then(setParticipants).catch(() => undefined);
  }, [chat.id, isGroupChat]);

  const refreshMentionQuery = (value: string, caret: number | null) => {
    if (!isGroupChat || caret === null) { setMentionQuery(undefined); return; }
    const next = activeMentionQuery(value, caret);
    setMentionQuery(next);
    if (next) { setMentionIndex(0); loadParticipants(); }
  };

  const chooseMention = (participant: ChatParticipant) => {
    if (!mentionQuery) return;
    const caret = textarea.current?.selectionStart ?? text.length;
    const result = insertMention(text, mentionQuery.start, caret, participant);
    setText(result.text);
    if (result.pending) setPendingMentions((current) => [...current, result.pending!]);
    setMentionQuery(undefined);
    requestAnimationFrame(() => {
      textarea.current?.focus();
      textarea.current?.setSelectionRange(result.caret, result.caret);
    });
  };

  // «Упомянуть» from the participants list lands here, at the caret.
  useEffect(() => {
    const onMention = (event: Event) => {
      const detail = (event as CustomEvent<{ chatID: string; participant: ChatParticipant }>).detail;
      if (detail?.chatID !== chat.id) return;
      const input = textarea.current;
      const caret = input?.selectionStart ?? text.length;
      const before = text.slice(0, caret);
      const spacer = before && !/\s$/.test(before) ? ' ' : '';
      const withAt = `${before}${spacer}@`;
      const result = insertMention(withAt + text.slice(caret), withAt.length - 1, withAt.length, detail.participant);
      setText(result.text);
      if (result.pending) setPendingMentions((current) => [...current, result.pending!]);
      requestAnimationFrame(() => {
        input?.focus();
        input?.setSelectionRange(result.caret, result.caret);
      });
    };
    window.addEventListener('morgancrm:mention', onMention);
    return () => window.removeEventListener('morgancrm:mention', onMention);
  }, [chat.id, text]);

  useEffect(() => {
    const remote = {
      text: chat.draftText ?? '',
      replyTo: chat.draftReplyToMessageID,
    };

    const current = liveDraft.current;
    const previousServer = serverDraft.current;

    const localIsClean =
      current.text === previousServer.text &&
      current.replyTo === previousServer.replyTo;

    const remoteMatchesLocal =
      remote.text === current.text &&
      remote.replyTo === current.replyTo;

    serverDraft.current = remote;

    if (remoteMatchesLocal) {
      return;
    }

    // A draft changed on another Telegram client.
    // Do not destroy unsaved keystrokes in this browser.
    if (localIsClean) {
      liveDraft.current = remote;
      setText(remote.text);
    }
  }, [
    chat.draftText,
    chat.draftReplyToMessageID,
  ]);

  useEffect(() => {
    const snapshot = {
      text,
      replyTo: reply?.id,
    };

    liveDraft.current = snapshot;

    window.clearTimeout(draftTimer.current);

    const saved = serverDraft.current;

    if (
      snapshot.text === saved.text &&
      snapshot.replyTo === saved.replyTo
    ) {
      return undefined;
    }

    draftTimer.current = window.setTimeout(() => {
      void api
        .setDraft(
          chat.id,
          snapshot.text,
          snapshot.replyTo,
        )
        .catch((error) => {
          console.warn(
            '[draft] sync failed',
            error,
          );
        });
    }, 700);

    return () => {
      window.clearTimeout(draftTimer.current);
    };
  }, [
    chat.id,
    text,
    reply?.id,
  ]);

  useEffect(() => {
    const chatID = chat.id;

    return () => {
      window.clearTimeout(draftTimer.current);

      const current = liveDraft.current;
      const saved = serverDraft.current;

      if (
        current.text === saved.text &&
        current.replyTo === saved.replyTo
      ) {
        return;
      }

      // Closing/minimizing/switching chats must not lose the last
      // characters typed during the debounce window.
      void api
        .setDraft(
          chatID,
          current.text,
          current.replyTo,
        )
        .catch((error) => {
          console.warn(
            '[draft] final flush failed',
            error,
          );
        });
    };
  }, [chat.id]);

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

    if (attachments.length > 0 && scheduledISO) {
      setScheduleError('Отложенная отправка нескольких вложений пока не поддерживается.');
      return;
    }

    const value = text;
    const queuedFiles = [...attachments];
    const isAttachmentBatch = queuedFiles.length > 0;

    // Для обычного текста сохраняем прежнее optimistic-поведение.
    if (!isAttachmentBatch) {
      setText('');
      if (textarea.current) textarea.current.style.height = 'auto';
    }

    setBusy(true);

    try {
      if (isAttachmentBatch) {
        let caption = value;
        let replyTo = reply?.id;

        const sendAsFile = asFile && hasMedia;
        const albumEligible =
          queuedFiles.length >= 2 &&
          queuedFiles.length <= 10 &&
          queuedFiles.reduce((sum, file) => sum + file.size, 0)
            <= (sendAsFile ? 64 : 48) * 1024 * 1024 &&
          (sendAsFile ||
            queuedFiles.every(
              (file) =>
                file.type.startsWith('image/') ||
                file.type.startsWith('video/')
            ));

        if (albumEligible) {
          // Одна операция TDLib вместо нескольких sendMessage.
          await onSendAlbum(queuedFiles, caption, replyTo, sendAsFile);

          setAttachments((current) =>
            current.filter((file) => !queuedFiles.includes(file))
          );
          setText('');
          if (textarea.current) textarea.current.style.height = 'auto';
        } else {
          // Документы, одиночные фото и неподходящие наборы
          // продолжают использовать существующую отправку.
          for (const file of queuedFiles) {
            await onSendMedia(file, caption, replyTo, sendAsFile ? { asFile: true } : undefined);

            setAttachments((current) =>
              current.filter((item) => item !== file)
            );

            if (caption) {
              caption = '';
              setText('');
              if (textarea.current) textarea.current.style.height = 'auto';
            }

            replyTo = undefined;
          }
        }

        onCancelReply();
      } else {
        const mentions = placeMentions(value, pendingMentions);
        await onSend(value, reply?.id, scheduledISO, mentions);
        setPendingMentions([]);
      }

      setScheduledFor('');
      setScheduleOpen(false);
    } catch {
      // Для обычного текста возвращаем draft.
      // Для вложений оставляем в очереди только ещё не отправленные файлы.
      if (!isAttachmentBatch) setText(value);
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

  const queueFiles = (files?: FileList | readonly File[] | null) => {
    if (!files?.length) return;

    const selected = Array.from(files);
    const tooLarge = selected.filter((file) => file.size > MAX_UPLOAD_BYTES);
    const valid = selected.filter((file) => file.size > 0 && file.size <= MAX_UPLOAD_BYTES);

    if (tooLarge.length > 0) {
      window.alert(
        `Не добавлены файлы больше 2 ГБ (предел Telegram):\n${tooLarge.map((file) => file.name).join('\n')}`,
      );
    }

    if (valid.length > 0) {
      setAttachments((current) => [...current, ...valid]);
    }

    // Разрешает повторно выбрать тот же самый файл.
    if (fileInput.current) fileInput.current.value = '';
  };

  const arrangeOpen = arranging && attachments.length > 0;

  const moveAttachment = (from: number, to: number) => {
    if (busy || from === to || to < 0) return;
    setAttachments((current) => {
      if (to >= current.length) return current;
      const next = [...current];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item!);
      return next;
    });
  };

  const removeAttachment = (file: File) => {
    if (busy) return;
    setAttachments((current) => current.filter((item) => item !== file));
  };

  const filesFromClipboard = (data: DataTransfer): File[] => {
    const candidates: File[] = [];

    for (const file of Array.from(data.files ?? [])) {
      candidates.push(file);
    }

    for (const item of Array.from(data.items ?? [])) {
      if (item.kind !== 'file') continue;

      const file = item.getAsFile();

      if (file) {
        candidates.push(file);
      }
    }

    const seen = new Set<string>();

    return candidates.filter((file) => {
      const key = [
        file.name,
        file.size,
        file.type,
        file.lastModified,
      ].join(':');

      if (seen.has(key)) {
        return false;
      }

      seen.add(key);
      return true;
    });
  };

  const pasteFiles = (data: DataTransfer): boolean => {
    const files = filesFromClipboard(data);

    if (files.length === 0) {
      return false;
    }

    queueFiles(files);
    return true;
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
            <small>{replyQuote ? 'Цитата' : 'Ответ'}</small>
            <strong>{reply.senderName || (reply.isOutgoing ? 'Вы' : 'Собеседник')}: {replyQuote ? <span className="reply-quote-text">«{replyQuote}»</span> : messagePreview(reply)}</strong>
          </span>
          <button onClick={onCancelReply} aria-label="Отменить ответ"><X size={14} /></button>
        </div>
      )}
      {attachments.length > 0 && (
        <div className="attachment-drafts" aria-label="Прикрепленные файлы">
          {attachments.map((file, index) => (
            <AttachmentDraft
              key={`${file.name}-${file.size}-${file.lastModified}`}
              file={file}
              index={index}
              total={attachments.length}
              busy={busy}
              onRemove={() => removeAttachment(file)}
              onOpen={() => setArranging(true)}
            />
          ))}
          {hasMedia && (
            <label className={`attachment-asfile ${asFile ? 'on' : ''}`} title="Фото и видео уйдут файлами — Telegram не будет их сжимать">
              <input type="checkbox" checked={asFile} disabled={busy} onChange={(event) => setAsFile(event.target.checked)} />
              Без сжатия (файлом)
            </label>
          )}
          {attachments.length > 1 && (
            <button type="button" className="attachment-arrange" disabled={busy} onClick={() => setArranging(true)}>
              Порядок и состав
            </button>
          )}
        </div>
      )}

      {arrangeOpen && (
        <AttachmentArrangeDialog
          files={attachments}
          onMove={moveAttachment}
          onRemove={removeAttachment}
          onClose={() => setArranging(false)}
        />
      )}

      {suggestions.length > 0 && (
        <div className="mention-suggestions" role="listbox" aria-label="Кого упомянуть">
          {suggestions.map((participant, index) => (
            <button
              key={participant.id}
              type="button"
              role="option"
              aria-selected={index === mentionIndex}
              className={index === mentionIndex ? 'active' : undefined}
              // mousedown, not click: the textarea must not lose its caret first.
              onMouseDown={(event) => { event.preventDefault(); chooseMention(participant); }}
              onMouseEnter={() => setMentionIndex(index)}
            >
              <ChatAvatar id={participant.id} title={participant.name} fileID={participant.avatarFileID} />
              <span>
                <b>{participant.name}</b>
                <small>{participant.username ? `@${participant.username}` : 'без @username — упоминание по имени'}{participant.isBot ? ' · бот' : ''}</small>
              </span>
            </button>
          ))}
        </div>
      )}

      {replyKeyboard && (
        <ReplyKeyboard
          markup={replyKeyboard.markup}
          onClose={onHideKeyboard}
          onPress={(label) => {
            void onSend(label, reply?.id);
            if (replyKeyboard.markup.oneTime) onHideKeyboard();
          }}
        />
      )}
      {bot && (
        <BotBar
          chatID={chat.id}
          info={bot}
          onInsert={(command) => {
            setText(command);
            window.requestAnimationFrame(() => textarea.current?.focus());
          }}
        />
      )}
      <div className="composer" data-expand-scope>
        <input
          ref={fileInput}
          type="file"
          hidden
          multiple
          aria-label="Вложения"
          onChange={(event) => queueFiles(event.target.files)}
        />
        <button className={`composer-action attach-button ${chat.kind === 'whatsapp' ? 'wa-hidden' : ''}`} onClick={() => fileInput.current?.click()} title="Прикрепить фото или файл" disabled={busy}>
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
            refreshMentionQuery(event.target.value, event.target.selectionStart);
            if (textarea.current) {
              textarea.current.style.height = 'auto';
              textarea.current.style.height = `${Math.min(textarea.current.scrollHeight, 132)}px`;
            }
          }}
          onClick={(event) => refreshMentionQuery(text, event.currentTarget.selectionStart)}
          onBlur={() => window.setTimeout(() => setMentionQuery(undefined), 120)}
          aria-autocomplete={isGroupChat ? 'list' : undefined}
          aria-expanded={suggestions.length > 0}
          onKeyDown={(event) => {
            if (suggestions.length > 0 && !event.nativeEvent.isComposing) {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const step = event.key === 'ArrowDown' ? 1 : -1;
                setMentionIndex((current) => (current + step + suggestions.length) % suggestions.length);
                return;
              }
              if (event.key === 'Enter' || event.key === 'Tab') {
                event.preventDefault();
                chooseMention(suggestions[Math.min(mentionIndex, suggestions.length - 1)]);
                return;
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                setMentionQuery(undefined);
                return;
              }
            }
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
          onPaste={(event) => {
            if (!pasteFiles(event.clipboardData)) {
              return;
            }

            event.preventDefault();
          }}
          placeholder="Сообщение…"
          rows={1}
          aria-label="Сообщение"
          data-expand-title={`Сообщение · ${chat.title}`}
        />
        <button
          type="button"
          className="composer-action mobile-only composer-expand"
          aria-label="Развернуть поле ввода"
          title="Развернуть на весь экран"
          onClick={() => window.dispatchEvent(new CustomEvent('morgancrm:expand', { detail: { target: textarea.current } }))}
        >
          <Maximize2 size={16} />
        </button>
        <span className="composer-hint">⌘V — файл · ⇧ Enter — новая строка</span>
        {chat.kind !== 'whatsapp' && <QuickReplies chatID={chat.id} disabled={busy} onInsert={(value) => setText((current) => (current.trim() ? `${current.replace(/\s+$/, '')}\n${value}` : value))} />}
        {!text.trim() && chat.kind !== 'whatsapp' && <button className="composer-action" onClick={() => setRecorderKind('audio')} title="Записать голосовое" disabled={busy} aria-label="Записать голосовое"><Mic size={16} /></button>}
        {!text.trim() && chat.kind !== 'whatsapp' && <button className="composer-action" onClick={() => setRecorderKind('video')} title="Записать видео" disabled={busy} aria-label="Записать видео"><Video size={16} /></button>}
        <button className="send-button" onClick={() => void submit()} disabled={!canSubmit} aria-label="Отправить сообщение" data-expand-submit="Отправить">
          {busy ? <LoaderCircle size={17} className="spin" /> : <Send size={16} />}
        </button>
      </div>
      {emojiOpen && (
        <div className="composer-emoji-picker" role="dialog" aria-label="Эмодзи">
          <button type="button" className="mobile-only emoji-close" onClick={() => setEmojiOpen(false)}>Готово</button>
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
          onSend={(file, meta) =>
            onSendMedia(
              file,
              '',
              reply?.id,
              recorderKind === 'video'
                ? {
                    asVideoNote: true,
                    duration: meta.duration,
                  }
                : { asVoice: true, duration: meta.duration },
            )
          }
        />
      )}
    </div>
  );
}
