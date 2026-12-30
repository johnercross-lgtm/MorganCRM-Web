export type Authorization = {
  state: string;
  prompt?: string;
  hint?: string;
  error?: string;
  credentialsConfigured: boolean;
  accountName?: string;
  /** The signed-in Telegram account, for recognising mentions of you. */
  userID?: string;
  username?: string;
  /** Telegram Premium: voice-to-text needs it. */
  isPremium?: boolean;
};

/** One @-mention inside a message, in UTF-16 offsets — JavaScript's own string units. */
export type Mention = { offset: number; length: number; userID?: string; username?: string };

/** A person (or a public chat) a click should open. */
export type PersonTarget = { userID?: string; username?: string; name?: string };

/** A message where you were mentioned, for the Focus feed. */
export type MentionFeedItem = {
  id: string;
  chatID: string;
  chatTitle: string;
  chatAvatarFileID?: string;
  messageID: string;
  senderUserID?: string;
  senderName?: string;
  text: string;
  mentions: Mention[];
  date: DateValue;
  isUnread: boolean;
  /** `mention` — named with @ or by name; `reply` — a reply to your message. */
  kind: 'mention' | 'reply';
};

/** A mention typed into the composer for someone without a @username. */
export type ComposerMention = { offset: number; length: number; userID: string };

export type DateValue = string | number;

/** Colour tokens are the native ones; the stylesheet maps each to a pair. */
export type ColorToken =
  | 'gray' | 'red' | 'orange' | 'yellow' | 'green'
  | 'teal' | 'blue' | 'indigo' | 'purple' | 'pink';

export type CRMFolder = {
  id: string;
  title: string;
  color: ColorToken;
  sortOrder: number;
  parentID?: string;
  isFocusPinned: boolean;
  statusIDs: string[];
  chatCount: number;
  unreadCount: number;
};

/** `role` is what behaviour branches on — never the title, which is user text. */
export type CRMStatus = {
  id: string;
  title: string;
  color: ColorToken;
  sortOrder: number;
  role: 'none' | 'needsAction' | 'inProgress' | 'waiting' | 'done' | 'archived' | 'custom';
  isSystem: boolean;
  isHidden: boolean;
  chatCount: number;
};

export type CRMVocabulary = {
  id: string;
  title: string;
  color: ColorToken;
  sortOrder: number;
  chatCount: number;
};

export type CRMLaneCounts = {
  working: number;
  unread: number;
  waiting: number;
  archived: number;
  unsorted: number;
  excluded: number;
  focusPinned: number;
};

export type CRMCatalog = {
  folders: CRMFolder[];
  statuses: CRMStatus[];
  tags: CRMVocabulary[];
  labels: CRMVocabulary[];
  lanes: CRMLaneCounts;
};

export type CRMVisibility = 'undecided' | 'included' | 'excluded';
export type CRMPriority = 'none' | 'low' | 'normal' | 'high' | 'critical';

export type Chat = {
  id: string;
  title: string;
  username?: string;
  avatarFileID?: string;
  preview: string;
  lastMessageAt?: DateValue;
  unreadCount: number;
  pinned: boolean;
  telegramArchived: boolean;
  kind: string;
  visibility: CRMVisibility;
  visibilitySource: string;
  statusID: string;
  projectID?: string;
  projectTitle?: string;
  additionalProjectIDs: string[];
  priority: CRMPriority;
  isArchived: boolean;
  note: string;
  nextAction: string;
  nextActionDueAt?: DateValue;
  tariffName?: string;
  tariffPrice?: string;
  tariffPeriod?: string;
  mcp?: string;
  agentProject?: string;
  /** The basic group this supergroup replaced. */
  migratedFromChatID?: string;
  tagIDs: string[];
  labelIDs: string[];
  tagNames: string[];
  labelNames: string[];
  isFocusPinned: boolean;
  isNoteFocusPinned: boolean;
  detectedProjectName?: string;
  hasNote: boolean;
  hasNextAction: boolean;
  hasOpenTask: boolean;
  hasScheduledMessages: boolean;
  draftText?: string;
  draftReplyToMessageID?: string;
};

export type ChatDetails = {
  chatID: string;
  presence?: 'online' | 'recently' | 'lastWeek' | 'lastMonth' | 'lastSeen' | 'offline';
  lastSeenAt?: DateValue;
  memberCount?: number;
  onlineMemberCount?: number;
  bio?: string;
  isVerified: boolean;
  canSendMessages: boolean;
  canReactToMessages?: boolean;
  availableReactions: string[];
};

export type ChatParticipant = {
  id: string;
  name: string;
  username?: string;
  avatarFileID?: string;
  isBot: boolean;
};

export type Media = {
  kind: string;
  fileID?: string;
  name?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  duration?: number;
  waveform?: number[];
  /** Bytes Telegram expects the file to have, when it says. */
  size?: number;
  /** Photos: the largest rendition, for the viewer. */
  fullFileID?: string;
  /** Voice and video notes: Telegram's speech-to-text (Premium). */
  transcript?: string;
  transcriptState?: 'pending' | 'text' | 'error';
  transcriptError?: string;
};

/** Where one Telegram file stands on this machine, in TDLib's own numbers. */
export type FileProgress = {
  fileID: string;
  /** 0 while Telegram has not said how big the file is. */
  size: number;
  downloadedSize: number;
  isDownloading: boolean;
  isDownloaded: boolean;
  canBeDownloaded: boolean;
};

export type Reaction = { key: string; value?: string; count: number; isChosen: boolean };
export type ReactionOption = { value: string; emoji: string };

export type ReplyMarkupButton = {
  text: string;
  type: 'text' | 'url' | 'callback' | 'webApp' | 'switchInline' | 'loginUrl' | 'copyText' | 'phone' | 'location' | 'poll' | 'unsupported';
  value?: string;
};
export type ReplyMarkup = {
  kind: 'inline' | 'keyboard' | 'remove' | 'forceReply';
  rows: ReplyMarkupButton[][];
  placeholder?: string;
  oneTime: boolean;
  persistent: boolean;
};
export type BotInfo = {
  isBot: boolean; userID?: string; name?: string; username?: string; description?: string;
  commands: { command: string; description: string }[];
  menuButton?: { text: string; url: string };
  hasMainWebApp: boolean; inlinePlaceholder?: string;
};
export type CallbackAnswer = { text?: string; showAlert: boolean; url?: string };
export type WebAppLaunch = { launchID: string; url: string; title: string; botUserID: string; mode: 'compact' | 'fullSize' | 'fullScreen' };
export type WebAppInput = { source: 'main' | 'menu' | 'button'; url?: string; messageID?: string; theme?: 'light' | 'dark' };

export type SharedKind = 'media' | 'files' | 'music' | 'voice' | 'links' | 'gifs';
export type SharedPage = { messages: Message[]; nextCursor?: string; total: number };
export type SharedCounts = { media: number; files: number; music: number; voice: number; links: number; gifs: number; groups?: number };
export type CommonGroup = { id: string; title: string; avatarFileID?: string };

export type Message = {
  id: string;
  chatID: string;
  text: string;
  date: DateValue;
  isOutgoing: boolean;
  sendingState: string;
  replyToMessageID?: string;
  replyToChatID?: string;
  replyQuote?: string;
  senderID?: string;
  /** Present only when the sender is a person, so their name can open a private chat. */
  senderUserID?: string;
  senderName?: string;
  mentions?: Mention[];
  /** You are mentioned in this message. */
  mentionsMe?: boolean;
  media?: Media;
  mediaAlbumID?: string;
  reactions: Reaction[];
  /** Bot buttons: an inline keyboard under the message, or a reply keyboard. */
  replyMarkup?: ReplyMarkup;
  /** A membership or title event, already written as a sentence. */
  serviceText?: string;
  forwardedFrom?: string;
  editedAt?: DateValue;
  /** Only ever what TDLib reported; `undefined` means "not asked yet". */
  canBeEdited?: boolean;
  canBeDeletedForSelf?: boolean;
  canBeDeletedForAll?: boolean;
  /** Set on a bubble that exists only until the server confirms the send. */
  isOptimistic?: boolean;
};

export type MessagePage = {
  chatID: string;
  messages: Message[];
  hasOlder: boolean;
  hasNewer: boolean;
  oldestID?: string;
  newestID?: string;
};

export type CRMTaskPriority = 'none' | 'low' | 'medium' | 'high';

export type CRMTask = {
  id: string;
  title: string;
  dueDate?: DateValue;
  isCompleted: boolean;
  chatID?: string;
  chatTitle?: string;
  /** `dueDate` carries a real time of day, not the noon of a date-only task. */
  hasExplicitTime?: boolean;
  note?: string;
  priority?: CRMTaskPriority;
  createdAt?: DateValue;
  completedAt?: DateValue;
};

/** What the task panel sends to create or change a task. */
export type CRMTaskInput = {
  title?: string;
  /** ISO 8601 (no milliseconds) — Unix numbers are rejected by the backend. */
  dueDate?: string;
  clearDueDate?: boolean;
  hasExplicitTime?: boolean;
  note?: string;
  priority?: CRMTaskPriority;
};

export type FocusNextAction = {
  chatID: string;
  chatTitle: string;
  text: string;
  dueAt?: DateValue;
};

export type ClientAccess = {
  id: string;
  title: string;
  login: string;
  url: string;
  note: string;
  hasPassword: boolean;
};

export type ClientAccessInput = {
  title?: string;
  login?: string;
  password?: string;
  clearPassword?: boolean;
  url?: string;
  note?: string;
};

export type UsefulLink = { id: string; title: string; url: string };
export type UsefulLinkInput = { title?: string; url?: string };
/** A working bookmark pinned to the Focus sidebar, not tied to a client. */
export type FocusLink = { id: string; title: string; url: string };

export type ChatContext = {
  chat: Chat;
  catalog: CRMCatalog;
  tasks: CRMTask[];
  details?: ChatDetails;
};

export type FocusAttention = {
  id: string;
  chatID?: string;
  title: string;
  detail?: string;
  kinds: string[];
  kindTitles: string[];
};

export type FocusPin = { id: string; kind: 'chat' | 'folder'; objectID: string; title: string };
export type FocusNote = {
  id: string;
  kind: 'chat' | 'workspace';
  chatID?: string;
  chatTitle?: string;
  title?: string;
  text: string;
  updatedAt?: DateValue;
};

export type CalendarInfo = { id: string; summary: string; primary: boolean; backgroundColor?: string; writable: boolean };
export type CalendarEvent = {
  id: string; calendarID: string; calendarSummary: string; calendarColor?: string;
  title: string; startsAt: string; endsAt: string; isAllDay: boolean;
  description?: string; conferenceLink?: string; location?: string; htmlLink?: string;
  eventIdentifier: string; recurring: boolean; writable: boolean;
};
export type CalendarEventInput = {
  calendarID?: string; title?: string; startsAt?: string; endsAt?: string; isAllDay?: boolean;
  location?: string; notes?: string; eventIdentifier?: string; occurrence?: string; span?: 'this' | 'future';
};
export type CalendarAgenda = { date: string; calendarID: string; events: CalendarEvent[] };
export type CalendarSnapshot = { configured: boolean; connected: boolean; events: CalendarEvent[]; error?: string };
export type ProjectAccess = {
  id: string; projectID: string; title: string; sourceName: string; login: string;
  hasPassword: boolean; lastImportedAt?: DateValue;
};
export type ProjectAccessImportRow = {
  projectID: string;
  chatID?: string;
  chatTitle?: string;
  title?: string;
  login: string;
  password?: string;
};
export type ProjectAccessImportInput = { rows: ProjectAccessImportRow[] };
export type ProjectAccessImportResult = {
  created: number;
  updated: number;
  unchanged: number;
  failed: number;
  issues: { rowNumber: number; reason: string }[];
};
export type MeetingLinkSettings = { primaryMeetURL: string };

export type FocusScheduledMessage = {
  id: string;
  chatID: string;
  chatTitle: string;
  text: string;
  scheduledFor: DateValue;
};

export type FocusData = {
  unreadCount: number;
  workingChats: number;
  attentionCount: number;
  todayChats: Chat[];
  attention: FocusAttention[];
  pins: FocusPin[];
  pinnedChats: Chat[];
  notes: FocusNote[];
  workspaceNotes: FocusNote[];
  todayTasks: CRMTask[];
  openTasks: CRMTask[];
  scheduledMessages: FocusScheduledMessage[];
  nextActions?: FocusNextAction[];
};

export type ServerEvent = {
  type: string;
  chatID?: string;
  chat?: Chat;
  message?: Message;
  /** Previous temporary Telegram message id, supplied when a send is finalized. */
  previousMessageID?: string;
  messageID?: string;
  unreadCount?: number;
  details?: ChatDetails;
  actor?: string;
  /** Download state of one file, for `media.progress`. */
  file?: FileProgress;
  /** A new mention of you, for `mention.created`. */
  mention?: MentionFeedItem;
};

export type SystemSnapshot = {
  cpuPercent: number | null;
  memoryUsed: number;
  memoryTotal: number;
  thermalState: string;
};

export type ChatExportFormat = 'html' | 'txt' | 'json' | 'csv';

export type ChatExportKind = 'photo' | 'video' | 'audio' | 'document';

export type ChatExportInput = {
  /** Omitted for a files-only export. */
  format?: ChatExportFormat;
  /** ISO 8601 without milliseconds. */
  from?: string;
  to?: string;
  /** The newest N messages. */
  limit?: number;
  /** Exactly these messages. */
  messageIDs?: string[];
  /** Files too; the export then comes as a ZIP. */
  includeMedia?: boolean;
  /** Just the photos, videos and documents — no text file at all. */
  filesOnly?: boolean;
  /** With `filesOnly`: which kinds; omitted means all. */
  kinds?: ChatExportKind[];
  /** With `filesOnly`: an absolute folder on this Mac to save into. */
  saveTo?: string;
  /** With `saveTo`: put them in a subfolder named after the chat. */
  subfolder?: boolean;
};

export type ChatExportJob = {
  id: string;
  chatID: string;
  state: 'running' | 'done' | 'failed' | 'cancelled';
  phase: 'messages' | 'media' | 'packing' | 'done';
  fetched: number;
  mediaTotal: number;
  mediaDone: number;
  mediaFailed: number;
  fileName?: string;
  byteSize?: number;
  error?: string;
  /** A files-only export saved into a folder: where, and how many files. */
  savedTo?: string;
  fileCount?: number;
};

export type FolderChoice = { title: string; path: string };

/** Telegram Business (Premium): quick replies, away/greeting messages, opening hours. */
export type QuickReply = { id: number; name: string; messageCount: number; text?: string; hasMedia: boolean };
export type BusinessAudience = 'all' | 'new' | 'existing' | 'contacts' | 'nonContacts' | 'custom';
export type BusinessAway = { enabled: boolean; shortcutID?: number; audience: BusinessAudience; schedule: 'always' | 'outsideHours' | 'custom'; startDate?: number; endDate?: number; offlineOnly: boolean };
export type BusinessGreeting = { enabled: boolean; shortcutID?: number; audience: BusinessAudience; inactivityDays: number };
export type BusinessHours = { enabled: boolean; timeZone: string; intervals: { startMinute: number; endMinute: number }[] };
export type BusinessState = { isPremium: boolean; shortcuts: QuickReply[]; away: BusinessAway; greeting: BusinessGreeting; openingHours: BusinessHours };
