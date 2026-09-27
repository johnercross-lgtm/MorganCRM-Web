import type {
  Authorization, Chat, ChatContext, ChatDetails, CRMCatalog, CRMTask,
  FocusData, GoogleCalendarSnapshot, Message, MessagePage, ServerEvent,
} from './types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers },
    cache: 'no-store',
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : `Ошибка сервера (${response.status})`);
  return body as T;
}

const id = (value: string) => encodeURIComponent(value);

export const api = {
  status: () => request<Authorization>('/status'),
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
  history: (chatID: string, cursor: string, direction: 'older' | 'newer') =>
    request<MessagePage>(`/chats/${id(chatID)}/messages?${direction === 'older' ? 'before' : 'after'}=${id(cursor)}`),
  context: (chatID: string) => request<ChatContext>(`/chats/${id(chatID)}`),
  details: (chatID: string) => request<ChatDetails>(`/chats/${id(chatID)}/details`),

  sendMessage: (chatID: string, text: string, replyToMessageID?: string, scheduledFor?: string) =>
    request<Message>(`/chats/${id(chatID)}/messages`, { method: 'POST', body: JSON.stringify({ text, replyToMessageID, scheduledFor }) }),
  sendMedia: (chatID: string, fileName: string, mimeType: string, dataBase64: string, caption: string, replyToMessageID?: string) =>
    request<Message>(`/chats/${id(chatID)}/media`, { method: 'POST', body: JSON.stringify({ fileName, mimeType, dataBase64, caption, replyToMessageID }) }),

  /** Asks Telegram what this one message allows. Never inferred locally. */
  messageActions: (chatID: string, messageID: string) =>
    request<Message>(`/chats/${id(chatID)}/messages/${id(messageID)}/actions`),
  messageContext: (chatID: string, messageID: string) =>
    request<MessagePage>(`/chats/${id(chatID)}/messages/${id(messageID)}/context`),
  availableReactions: (chatID: string, messageID: string) =>
    request<{ emojis: string[] }>(`/chats/${id(chatID)}/messages/${id(messageID)}/available-reactions`),
  editMessage: (chatID: string, messageID: string, text: string) =>
    request<Message>(`/chats/${id(chatID)}/messages/${id(messageID)}`, { method: 'PATCH', body: JSON.stringify({ text }) }),
  deleteMessage: (chatID: string, messageID: string, revoke: boolean) =>
    request<{ status: string }>(`/chats/${id(chatID)}/messages/${id(messageID)}?revoke=${revoke}`, { method: 'DELETE' }),
  pinMessage: (chatID: string, messageID: string) =>
    request<{ status: string }>(`/chats/${id(chatID)}/messages/${id(messageID)}/pin`, { method: 'POST' }),
  forwardMessages: (chatID: string, destinationChatID: string, messageIDs: string[]) =>
    request<{ status: string }>(`/chats/${id(chatID)}/messages/forward`, { method: 'POST', body: JSON.stringify({ destinationChatID, messageIDs }) }),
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

  createTask: (chatID: string, title: string, dueDate?: number) =>
    request<CRMTask>(`/chats/${id(chatID)}/tasks`, { method: 'POST', body: JSON.stringify({ title, dueDate }) }),
  updateTask: (taskID: string, body: Record<string, unknown> = { toggle: true }) =>
    request<CRMTask>(`/tasks/${id(taskID)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteTask: (taskID: string) => request<{ status: string }>(`/tasks/${id(taskID)}`, { method: 'DELETE' }),

  focus: () => request<FocusData>('/focus'),
  googleCalendar: () => request<GoogleCalendarSnapshot>('/calendar/google'),
  configureGoogleCalendar: (settings: import('./types').GoogleCalendarSettings) =>
    request<GoogleCalendarSnapshot>('/settings/google-calendar', { method: 'PUT', body: JSON.stringify(settings) }),
  meetingLink: () => request<import('./types').MeetingLinkSettings>('/settings/meeting-link'),
  configureMeetingLink: (primaryMeetURL: string) =>
    request<import('./types').MeetingLinkSettings>('/settings/meeting-link', { method: 'PUT', body: JSON.stringify({ primaryMeetURL }) }),
  createFocusNote: (text: string) => request<import('./types').FocusNote>('/focus/notes', { method: 'POST', body: JSON.stringify({ text }) }),
  updateFocusNote: (noteID: string, text: string) => request<import('./types').FocusNote>(`/focus/notes/${id(noteID)}`, { method: 'PATCH', body: JSON.stringify({ text }) }),
  deleteFocusNote: (noteID: string) => request<{ status: string }>(`/focus/notes/${id(noteID)}`, { method: 'DELETE' }),
  mediaURL: (fileID: string) => `/api/media/${id(fileID)}`,
};

export function subscribeToEvents(onEvent: (event: ServerEvent) => void): () => void {
  let socket: WebSocket | undefined;
  let retryTimer: number | undefined;
  let stopped = false;
  let retryDelay = 500;

  const connect = () => {
    if (stopped) return;
    socket = new WebSocket('ws://localhost:8081/api/events');
    socket.addEventListener('open', () => { retryDelay = 500; });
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
    if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    socket?.close();
  };
}
