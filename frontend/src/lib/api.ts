import type {
  Authorization, BusinessAway, BusinessGreeting, BusinessHours, BusinessState, Chat, ChatContext, ChatDetails, ChatParticipant, ClientAccess, ClientAccessInput, CRMCatalog, CRMTask, CRMTaskInput,
  SystemSnapshot, ReactionOption,
    FocusData, FocusScheduledMessage, CalendarInfo, CalendarAgenda, CalendarSnapshot, CalendarEvent, CalendarEventInput,
    BotInfo, CommonGroup, SharedCounts, SharedKind, SharedPage, CallbackAnswer, WebAppInput, WebAppLaunch, Message, MessagePage, ProjectAccess, ProjectAccessImportInput, ProjectAccessImportResult, ServerEvent, UsefulLink, UsefulLinkInput,
} from './types';
import { withWhatsApp } from './whatsapp-channel';
import type { AgentBridge, AgentEntry, AgentFile, AgentOverview, AgentProject, AgentJob, AgentMergePreview, AgentReferences, AgentRename } from './agents';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers },
    cache: 'no-store',
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = typeof body.error === 'string'
      ? body.error
      : typeof body.error?.message === 'string'
        ? body.error.message
        : `Ошибка сервера (${response.status})`;
    throw new Error(message);
  }
  return body as T;
}

const id = (value: string) => encodeURIComponent(value);

const telegramApi = {
  // Project shell over ~/AI_Workspace/Agents (served to the local window only).
  agentsOverview: () => request<AgentOverview>('/agents/overview'),
  agentsList: (path: string) => request<AgentEntry[]>(`/agents/list?p=${id(path)}`),
  agentsSearch: (query: string) => request<AgentEntry[]>(`/agents/search?q=${id(query)}`),
  agentsFile: (path: string) => request<AgentFile>(`/agents/file?p=${id(path)}`),
  agentsBridge: (path: string) => request<AgentBridge>(`/agents/bridge?p=${id(path)}`),
  agentsRawURL: (path: string, download = false) => `/api/agents/raw?p=${id(path)}${download ? '&download=1' : ''}`,
  agentsSave: (path: string, content: string) => request<AgentFile>('/agents/file', { method: 'PUT', body: JSON.stringify({ path, content }) }),
  agentsCreateFile: (path: string) => request<AgentFile>('/agents/file', { method: 'POST', body: JSON.stringify({ path }) }),
  agentsCreateFolder: (path: string) => request<{ status: string }>('/agents/folder', { method: 'POST', body: JSON.stringify({ path }) }),
  agentsCreateProject: (name: string) => request<AgentProject>('/agents/project', { method: 'POST', body: JSON.stringify({ name }) }),
  agentsReferences: (project: string) => request<AgentReferences>(`/agents/references?p=${id(project)}`),
  agentsRenameProject: (from: string, title: string) =>
    request<AgentRename>('/agents/rename-project', { method: 'POST', body: JSON.stringify({ from, title }) }),
  agentsMergePreview: (from: string, to: string, mode: string) =>
    request<AgentMergePreview>(`/agents/merge-preview?from=${id(from)}&to=${id(to)}&mode=${mode}`),
  /** Starts the merge as a job; watch it with `agentsJob`. */
  agentsMerge: (from: string, to: string, mode: string) =>
    request<AgentJob>('/agents/merge', { method: 'POST', body: JSON.stringify({ from, to, mode }) }),
  agentsJob: (jobID: string) => request<AgentJob>(`/agents/jobs/${id(jobID)}`),
  agentsCancelJob: (jobID: string) => request<AgentJob>(`/agents/jobs/${id(jobID)}/cancel`, { method: 'POST' }),
  /** Like `agentsUpload`, but reports how many bytes have gone, and can be stopped. */
  agentsUploadWithProgress: (path: string, fileName: string, dataBase64: string, onProgress: (loaded: number, total: number) => void, signal?: AbortSignal) =>
    new Promise<AgentEntry>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/agents/upload');
      xhr.setRequestHeader('content-type', 'application/json');
      xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(event.loaded, event.total); };
      xhr.onload = () => {
        let body: { error?: string | { message?: string } } & Partial<AgentEntry> = {};
        try { body = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
        if (xhr.status >= 200 && xhr.status < 300) { resolve(body as AgentEntry); return; }
        const error = body.error;
        reject(new Error(typeof error === 'string' ? error : error?.message ?? `Ошибка сервера (${xhr.status})`));
      };
      xhr.onerror = () => reject(new Error('Нет связи с сервером.'));
      xhr.onabort = () => reject(new DOMException('Остановлено', 'AbortError'));
      signal?.addEventListener('abort', () => xhr.abort(), { once: true });
      xhr.send(JSON.stringify({ path, fileName, dataBase64 }));
    }),
  agentsMove: (from: string, to: string) => request<{ status: string }>('/agents/move', { method: 'POST', body: JSON.stringify({ from, to }) }),
  agentsTrash: (path: string) => request<{ quarantinePath: string }>('/agents/trash', { method: 'POST', body: JSON.stringify({ path }) }),
  agentsReveal: (path: string) => request<{ status: string }>('/agents/reveal', { method: 'POST', body: JSON.stringify({ path }) }),
  agentsUpload: (path: string, fileName: string, dataBase64: string) =>
    request<AgentEntry>('/agents/upload', { method: 'POST', body: JSON.stringify({ path, fileName, dataBase64 }) }),

  status: () => request<Authorization>('/status'),
  systemMonitor: () => request<SystemSnapshot>('/system/monitor'),
  credentials: (apiID: string, apiHash: string) =>
    request<Authorization>('/telegram/credentials', { method: 'POST', body: JSON.stringify({ apiID, apiHash }) }),
  authorization: (value: string, firstName?: string, lastName?: string) =>
    request<Authorization>('/telegram/authorization', { method: 'POST', body: JSON.stringify({ value, firstName, lastName }) }),

  /** The chats one destination holds. Membership is decided by the server. */
  chats: (lane = 'all', query = '') => {
    const params = new URLSearchParams({ lane });
    if (query) params.set('q', query);
    return request<Chat[]>(`/chats?${params.toString()}`);
  },
  catalog: () => request<CRMCatalog>('/catalog'),

  openChat: (chatID: string) => request<MessagePage>(`/chats/${id(chatID)}/open`, { method: 'POST' }),
  closeChat: (chatID: string) => request<{ status: string }>(`/chats/${id(chatID)}/close`, { method: 'POST' }),
  history: (chatID: string, cursor: string, direction: 'older' | 'newer') =>
    request<MessagePage>(`/chats/${id(chatID)}/messages?${direction === 'older' ? 'before' : 'after'}=${id(cursor)}`),
  context: (chatID: string) => request<ChatContext>(`/chats/${id(chatID)}`),
  details: (chatID: string) => request<ChatDetails>(`/chats/${id(chatID)}/details`),
  participants: (chatID: string) => request<ChatParticipant[]>(`/chats/${id(chatID)}/participants`),
  scheduledMessages: (chatID: string) =>
    request<FocusScheduledMessage[]>(`/chats/${id(chatID)}/scheduled-messages`),
  editScheduledMessageTime: (chatID: string, messageID: string, scheduledFor: string) =>
    request<{ status: string }>(
      `/chats/${id(chatID)}/scheduled-messages/${id(messageID)}`,
      { method: 'PATCH', body: JSON.stringify({ scheduledFor }) }
    ),

  setDraft: (
    chatID: string,
    text: string,
    replyToMessageID?: string,
  ) =>
    request<{ status: string }>(
      `/chats/${id(chatID)}/draft`,
      {
        method: 'PUT',
        body: JSON.stringify({
          text,
          replyToMessageID,
        }),
      },
    ),

  sendMessage: (
    chatID: string, text: string, replyToMessageID?: string, scheduledFor?: string,
    mentions?: import('./types').ComposerMention[], quote?: { text: string; position: number },
  ) =>
    request<Message>(`/chats/${id(chatID)}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        text, replyToMessageID, scheduledFor, mentions: mentions?.length ? mentions : undefined,
        replyQuote: replyToMessageID ? quote?.text : undefined,
        replyQuotePosition: replyToMessageID ? quote?.position : undefined,
      }),
    }),
  /** Working bookmarks pinned to the Focus sidebar. */
  focusLinks: () => request<import('./types').FocusLink[]>('/focus/links'),
  createFocusLink: (input: UsefulLinkInput) =>
    request<import('./types').FocusLink>('/focus/links', { method: 'POST', body: JSON.stringify(input) }),
  updateFocusLink: (linkID: string, input: UsefulLinkInput & { sortOrder?: number }) =>
    request<import('./types').FocusLink>(`/focus/links/${id(linkID)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  deleteFocusLink: (linkID: string) => request<{ status: string }>(`/focus/links/${id(linkID)}`, { method: 'DELETE' }),
  /** Messages where you were mentioned, across working groups and unread mentions. */
  mentionFeed: () => request<import('./types').MentionFeedItem[]>('/focus/mentions'),
  readMentions: (chatID: string) => request<{ status: string }>(`/chats/${id(chatID)}/mentions/read`, { method: 'POST' }),
  /** The private chat with a person; created in Telegram if it does not exist yet. Sends nothing. */
  openPrivateChat: (userID: string) => request<Chat>(`/users/${id(userID)}/chat`, { method: 'POST' }),
  /** Whatever a public @username points at — a person, a group or a channel. */
  openPublicChat: (username: string) => request<Chat>(`/usernames/${id(username.replace(/^@/, ''))}/chat`, { method: 'POST' }),
  sendMedia: (
    chatID: string,
    fileName: string,
    mimeType: string,
    dataBase64: string,
    caption: string,
    replyToMessageID?: string,
    options?: {
      asVideoNote?: boolean;
      asFile?: boolean;
      asVoice?: boolean;
      duration?: number;
    },
  ) =>
    request<Message>(
      `/chats/${id(chatID)}/media`,
      {
        method: 'POST',
        body: JSON.stringify({
          fileName,
          mimeType,
          dataBase64,
          caption,
          replyToMessageID,
          asVideoNote: options?.asVideoNote ?? false,
          duration: options?.duration,
          asFile: options?.asFile ?? false,
          asVoice: options?.asVoice ?? false,
        }),
      },
    ),
  /** A large file goes as the raw request body, not base64 inside JSON: no memory blow-up and no 64 MB ceiling (limit: 2 GB). */
  sendMediaRaw: (
    chatID: string,
    file: File,
    caption: string,
    replyToMessageID?: string,
    options?: { asVideoNote?: boolean; asFile?: boolean; asVoice?: boolean; duration?: number },
  ) => {
    const query = new URLSearchParams({ fileName: file.name, mimeType: file.type || 'application/octet-stream' });
    if (caption) query.set('caption', caption);
    if (replyToMessageID) query.set('replyTo', replyToMessageID);
    if (options?.asVideoNote) query.set('asVideoNote', '1');
    if (options?.asFile) query.set('asFile', '1');
    if (options?.asVoice) query.set('asVoice', '1');
    if (options?.duration) query.set('duration', String(options.duration));
    return request<Message>(`/chats/${id(chatID)}/media/upload?${query}`, { method: 'POST', body: file, headers: { 'content-type': file.type || 'application/octet-stream' } });
  },
  sendAlbum: (
    chatID: string,
    files: { fileName: string; mimeType: string; dataBase64: string }[],
    caption: string,
    replyToMessageID?: string,
    asFile?: boolean,
  ) =>
    request<Message[]>(`/chats/${id(chatID)}/media/album`, {
      method: 'POST',
      body: JSON.stringify({ files, caption, replyToMessageID, asFile }),
    }),


  /** Asks Telegram what this one message allows. Never inferred locally. */
  messageActions: (chatID: string, messageID: string) =>
    request<Message>(`/chats/${id(chatID)}/messages/${id(messageID)}/actions`),
  messageContext: (chatID: string, messageID: string) =>
    request<MessagePage>(`/chats/${id(chatID)}/messages/${id(messageID)}/context`),
  availableReactions: (chatID: string, messageID: string) =>
    request<ReactionOption[]>(`/chats/${id(chatID)}/messages/${id(messageID)}/available-reactions`),
  editMessage: (chatID: string, messageID: string, text: string) =>
    request<Message>(`/chats/${id(chatID)}/messages/${id(messageID)}`, { method: 'PATCH', body: JSON.stringify({ text }) }),
  deleteMessage: (chatID: string, messageID: string, revoke: boolean) =>
    request<{ status: string }>(`/chats/${id(chatID)}/messages/${id(messageID)}?revoke=${revoke}`, { method: 'DELETE' }),
  deleteMessages: (chatID: string, messageIDs: string[], revoke: boolean) =>
    request<{ status: string }>(`/chats/${id(chatID)}/messages/delete`, { method: 'POST', body: JSON.stringify({ messageIDs, revoke }) }),
  startExport: (chatID: string, input: import('./types').ChatExportInput) =>
    request<import('./types').ChatExportJob>(`/chats/${id(chatID)}/export`, { method: 'POST', body: JSON.stringify(input) }),
  exportStatus: (exportID: string) => request<import('./types').ChatExportJob>(`/exports/${id(exportID)}`),
  cancelExport: (exportID: string) => request<{ status: string }>(`/exports/${id(exportID)}`, { method: 'DELETE' }),
  exportFileURL: (exportID: string) => `/api/exports/${id(exportID)}/file`,
  /** The usual folders on this Mac (Загрузки, Рабочий стол…). */
  systemFolders: () => request<{ folders: import('./types').FolderChoice[] }>('/system/folders'),
  /** The system's own folder sheet; `path` is null when cancelled. */
  chooseFolder: () => request<{ path: string | null }>('/system/choose-folder', { method: 'POST' }),
  revealPath: (path: string) => request<{ status: string }>('/system/reveal', { method: 'POST', body: JSON.stringify({ path }) }),
  translate: (text: string, target = 'ru') =>
    request<{ text: string; detected: string }>('/translate', { method: 'POST', body: JSON.stringify({ text, target }) }),
  business: () => request<BusinessState>('/business'),
  saveBusinessAway: (value: BusinessAway) => request<{ status: string }>('/business/away', { method: 'PUT', body: JSON.stringify(value) }),
  saveBusinessGreeting: (value: BusinessGreeting) => request<{ status: string }>('/business/greeting', { method: 'PUT', body: JSON.stringify(value) }),
  saveBusinessHours: (value: BusinessHours) => request<{ status: string }>('/business/opening-hours', { method: 'PUT', body: JSON.stringify(value) }),
  addQuickReply: (name: string, text: string) => request<{ status: string }>('/business/shortcuts', { method: 'POST', body: JSON.stringify({ name, text }) }),
  deleteQuickReply: (shortcutID: number) => request<{ status: string }>(`/business/shortcuts/${shortcutID}`, { method: 'DELETE' }),
  sendQuickReply: (chatID: string, shortcutID: number) => request<{ status: string }>(`/chats/${id(chatID)}/quick-reply/${shortcutID}`, { method: 'POST' }),
  transcribeMessage: (chatID: string, messageID: string) =>
    request<{ status: string }>(`/chats/${id(chatID)}/messages/${id(messageID)}/transcribe`, { method: 'POST' }),
  pinMessage: (chatID: string, messageID: string) =>
    request<{ status: string }>(`/chats/${id(chatID)}/messages/${id(messageID)}/pin`, { method: 'POST' }),
  forwardMessages: (chatID: string, destinationChatID: string, messageIDs: string[], options: { comment?: string; hideAuthor?: boolean } = {}) =>
    request<{ status: string }>(`/chats/${id(chatID)}/messages/forward`, { method: 'POST', body: JSON.stringify({ destinationChatID, messageIDs, ...options }) }),
  reaction: (chatID: string, messageID: string, emoji: string, isChosen: boolean) =>
    request(`/chats/${id(chatID)}/messages/${id(messageID)}/reactions`, { method: 'POST', body: JSON.stringify({ emoji, isChosen }) }),

  updateCRM: (chatID: string, patch: Record<string, unknown>) =>
    request<ChatContext>(`/chats/${id(chatID)}/crm`, { method: 'PATCH', body: JSON.stringify(patch) }),
  setVisibility: (chatIDs: string[], visibility: string) =>
    request<Chat[]>('/chats/visibility', { method: 'POST', body: JSON.stringify({ chatIDs, visibility }) }),

  createFolder: (body: { title: string; parentID?: string; color?: string }) =>
    request<CRMCatalog>('/catalog/folders', { method: 'POST', body: JSON.stringify(body) }),
  updateFolder: (folderID: string, body: Record<string, unknown>) =>
    request<CRMCatalog>(`/catalog/folders/${id(folderID)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteFolder: (folderID: string) =>
    request<CRMCatalog>(`/catalog/folders/${id(folderID)}`, { method: 'DELETE' }),

  createStatus: (body: { title: string; color?: string }) =>
    request<CRMCatalog>('/catalog/statuses', { method: 'POST', body: JSON.stringify(body) }),
  updateStatus: (statusID: string, body: Record<string, unknown>) =>
    request<CRMCatalog>(`/catalog/statuses/${id(statusID)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteStatus: (statusID: string, replacementID?: string) =>
    request<CRMCatalog>(`/catalog/statuses/${id(statusID)}${replacementID ? `?replacement=${id(replacementID)}` : ''}`, { method: 'DELETE' }),

  createVocabulary: (kind: 'tags' | 'labels', body: { title: string; color?: string }) =>
    request<CRMCatalog>(`/catalog/${kind}`, { method: 'POST', body: JSON.stringify(body) }),
  updateVocabulary: (kind: 'tags' | 'labels', entryID: string, body: Record<string, unknown>) =>
    request<CRMCatalog>(`/catalog/${kind}/${id(entryID)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteVocabulary: (kind: 'tags' | 'labels', entryID: string) =>
    request<CRMCatalog>(`/catalog/${kind}/${id(entryID)}`, { method: 'DELETE' }),

  createTask: (chatID: string, input: CRMTaskInput & { title: string }) =>
    request<CRMTask>(`/chats/${id(chatID)}/tasks`, { method: 'POST', body: JSON.stringify(input) }),
  updateTask: (taskID: string, body: CRMTaskInput | { toggle: true } = { toggle: true }) =>
    request<CRMTask>(`/tasks/${id(taskID)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteTask: (taskID: string) => request<{ status: string }>(`/tasks/${id(taskID)}`, { method: 'DELETE' }),

  clientAccesses: (chatID: string) => request<ClientAccess[]>(`/chats/${id(chatID)}/accesses`),
  createClientAccess: (chatID: string, input: ClientAccessInput) =>
    request<ClientAccess>(`/chats/${id(chatID)}/accesses`, { method: 'POST', body: JSON.stringify(input) }),
  updateClientAccess: (accessID: string, input: ClientAccessInput) =>
    request<ClientAccess>(`/accesses/${id(accessID)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  clientAccessPassword: (accessID: string) => request<{ value: string }>(`/accesses/${id(accessID)}/password`),
  deleteClientAccess: (accessID: string) => request<{ status: string }>(`/accesses/${id(accessID)}`, { method: 'DELETE' }),

  usefulLinks: (chatID: string) => request<UsefulLink[]>(`/chats/${id(chatID)}/links`),
  createUsefulLink: (chatID: string, input: UsefulLinkInput) =>
    request<UsefulLink>(`/chats/${id(chatID)}/links`, { method: 'POST', body: JSON.stringify(input) }),
  updateUsefulLink: (linkID: string, input: UsefulLinkInput) =>
    request<UsefulLink>(`/links/${id(linkID)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  deleteUsefulLink: (linkID: string) => request<{ status: string }>(`/links/${id(linkID)}`, { method: 'DELETE' }),

  focus: () => request<FocusData>('/focus'),
  createCalendarEvent: (input: CalendarEventInput) =>
    request<CalendarEvent>('/calendar/event', { method: 'POST', body: JSON.stringify(input) }),
  updateCalendarEvent: (input: CalendarEventInput) =>
    request<CalendarEvent>('/calendar/event/update', { method: 'POST', body: JSON.stringify(input) }),
  deleteCalendarEvent: (input: CalendarEventInput) =>
    request<{ status: string }>('/calendar/event/delete', { method: 'POST', body: JSON.stringify(input) }),
  sharedMessages: (chatID: string, kind: SharedKind, cursor?: string) =>
    request<SharedPage>(`/chats/${id(chatID)}/shared?kind=${kind}&limit=30${cursor ? `&from=${id(cursor)}` : ''}`),
  sharedCounts: (chatID: string) => request<SharedCounts>(`/chats/${id(chatID)}/shared/counts`),
  commonGroups: (chatID: string) => request<{ groups: CommonGroup[] }>(`/chats/${id(chatID)}/common-groups`),
  pinnedMessages: (chatID: string) => request<{ messages: Message[] }>(`/chats/${id(chatID)}/pinned`),
  botInfo: (chatID: string) => request<BotInfo>(`/chats/${id(chatID)}/bot`),
  pressCallback: (chatID: string, messageID: string, data: string) =>
    request<CallbackAnswer>(`/chats/${id(chatID)}/messages/${id(messageID)}/callback`, { method: 'POST', body: JSON.stringify({ data }) }),
  openWebApp: (chatID: string, input: WebAppInput) =>
    request<WebAppLaunch>(`/chats/${id(chatID)}/webapp`, { method: 'POST', body: JSON.stringify(input) }),
  closeWebApp: (launchID: string) => request<{ status: string }>(`/webapp/${id(launchID)}/close`, { method: 'POST' }),
  connectCalendar: () => request<CalendarSnapshot>('/calendar/connect', { method: 'POST' }),
  calendarSnapshot: () => request<CalendarSnapshot>('/calendar'),
  calendarList: () => request<CalendarInfo[]>('/calendar/calendars'),
  calendarEvents: (date: string, calendarID: string) =>
    request<CalendarAgenda>(`/calendar/events?${new URLSearchParams({ date, calendarID }).toString()}`),
  importProjectAccesses: (input: ProjectAccessImportInput) =>
    request<ProjectAccessImportResult>('/project-accesses/import', { method: 'POST', body: JSON.stringify(input) }),
  projectAccesses: (projectID: string) => request<ProjectAccess[]>(`/projects/${id(projectID)}/accesses`),
  projectAccessPassword: (accessID: string) => request<{ value: string }>(`/project-accesses/${id(accessID)}/password`),
  deleteProjectAccess: (accessID: string) => request<{ status: string }>(`/project-accesses/${id(accessID)}`, { method: 'DELETE' }),
  meetingLink: () => request<import('./types').MeetingLinkSettings>('/settings/meeting-link'),
  configureMeetingLink: (primaryMeetURL: string) =>
    request<import('./types').MeetingLinkSettings>('/settings/meeting-link', { method: 'PUT', body: JSON.stringify({ primaryMeetURL }) }),
  createFocusNote: (title: string, text: string) =>
    request<import('./types').FocusNote>(
      '/focus/notes',
      { method: 'POST', body: JSON.stringify({ title, text }) }
    ),
  updateFocusNote: (noteID: string, title: string, text: string) =>
    request<import('./types').FocusNote>(
      `/focus/notes/${id(noteID)}`,
      { method: 'PATCH', body: JSON.stringify({ title, text }) }
    ),
  deleteFocusNote: (noteID: string) => request<{ status: string }>(`/focus/notes/${id(noteID)}`, { method: 'DELETE' }),
  mediaURL: (fileID: string) => `/api/media/${id(fileID)}`,
  /** Where a file stands, without downloading anything. */
  fileStatus: (fileID: string) => request<import('./types').FileProgress>(`/media/${id(fileID)}/status`),
  /** Starts a download and returns at once; progress follows as `media.progress` events. */
  startDownload: (fileID: string) =>
    request<import('./types').FileProgress>(`/media/${id(fileID)}/download`, { method: 'POST' }),
  cancelDownload: (fileID: string) =>
    request<import('./types').FileProgress>(`/media/${id(fileID)}/download`, { method: 'DELETE' }),
};

function isLoopbackPage(): boolean {
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/** `onReconnect` runs when a socket opens after an earlier one closed: events sent in between were never delivered. */
export function subscribeToEvents(onEvent: (event: ServerEvent) => void, onReconnect?: () => void): () => void {
  let socket: WebSocket | undefined;
  let retryTimer: number | undefined;
  let stopped = false;
  let retryDelay = 500;
  let wasConnected = false;
  let stream: EventSource | undefined;

  // Opened from another device (a phone), the loopback socket is unreachable:
  // the same events come through the page's own origin as a server-sent stream.
  const connectStream = () => {
    stream = new EventSource('/api/events/stream');
    stream.addEventListener('open', () => {
      if (wasConnected) onReconnect?.();
      wasConnected = true;
    });
    stream.addEventListener('message', (message) => {
      try { onEvent(JSON.parse(String(message.data)) as ServerEvent); }
      catch { /* Malformed frames do not prevent later events from being handled. */ }
    });
    stream.addEventListener('error', () => {
      // The browser reconnects by itself; if it gave up, start over.
      if (stream?.readyState === EventSource.CLOSED && !stopped) {
        stream = undefined;
        retryTimer = window.setTimeout(connect, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 8_000);
      }
    });
  };

  // A phone that slept comes back with a dead connection: reopen it and catch up.
  const onVisible = () => {
    if (document.visibilityState !== 'visible' || stopped || isLoopbackPage()) return;
    stream?.close();
    stream = undefined;
    if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    wasConnected = true;
    connect();
  };
  document.addEventListener('visibilitychange', onVisible);

  const connect = () => {
    if (stopped) return;
    if (!isLoopbackPage()) { connectStream(); return; }
    socket = new WebSocket('ws://localhost:8081/api/events');
    socket.addEventListener('open', () => {
      retryDelay = 500;
      if (wasConnected) onReconnect?.();
      wasConnected = true;
    });
    socket.addEventListener('message', (message) => {
      try { onEvent(JSON.parse(String(message.data)) as ServerEvent); }
      catch { /* Malformed frames do not prevent later events from being handled. */ }
    });
    socket.addEventListener('close', () => {
      if (!stopped) {
        retryTimer = window.setTimeout(connect, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 8_000);
      }
    });
    socket.addEventListener('error', () => socket?.close());
  };

  connect();
  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', onVisible);
    if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    socket?.close();
    stream?.close();
  };
}

/** Calls about WhatsApp chats go to the WhatsApp bridge; the rest is Telegram, as before. */
export const api = withWhatsApp(telegramApi);
