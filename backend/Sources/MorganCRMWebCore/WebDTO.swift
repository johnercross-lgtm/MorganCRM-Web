import Foundation

struct AuthorizationDTO: Codable, Sendable {
    var state: String
    var prompt: String?
    var hint: String?
    var error: String?
    var credentialsConfigured: Bool
    var accountName: String?
    /// Who is signed in, so the browser can tell a mention of *you* apart
    /// from any other mention.
    var userID: String? = nil
    var username: String? = nil
    /// Telegram Premium: voice-to-text and Business tools need it.
    var isPremium: Bool? = nil
}

struct TelegramCredentialsInput: Decodable, Sendable {
    let apiID: String
    let apiHash: String
}

struct AuthorizationInput: Decodable, Sendable {
    let value: String?
    let firstName: String?
    let lastName: String?
}

// MARK: - Чаты

/// What a chat row and the CRM header need, in one object: Telegram's
/// transport fields plus the CRM values the user owns. Catalogue entries are
/// sent as identifiers — the browser resolves titles and colours from the
/// catalogue it already holds, so renaming a status does not restate it here.
struct ChatDTO: Codable, Identifiable, Sendable {
    let id: String
    let title: String
    let username: String?
    let avatarFileID: String?
    let preview: String
    let lastMessageAt: Date?
    let unreadCount: Int
    let pinned: Bool
    let telegramArchived: Bool
    let kind: String
    let visibility: String
    let visibilitySource: String
    let statusID: String
    let projectID: String?
    let projectTitle: String?
    let additionalProjectIDs: [String]
    let priority: String
    let isArchived: Bool
    let note: String
    let nextAction: String
    let nextActionDueAt: Date?
    let tariffName: String?
    let tariffPrice: String?
    let tariffPeriod: String?
    let mcp: String?
    let agentProject: String?
    /// Id of the basic group this supergroup replaced (its links live there).
    let migratedFromChatID: String?
    let tagIDs: [String]
    let labelIDs: [String]
    let tagNames: [String]
    let labelNames: [String]
    let isFocusPinned: Bool
    let isNoteFocusPinned: Bool
    let detectedProjectName: String?
    /// The small markers a row carries, decided once per refresh rather than
    /// by every row filtering the whole task list for itself.
    let hasNote: Bool
    let hasNextAction: Bool
    let hasOpenTask: Bool
    let hasScheduledMessages: Bool
    let draftText: String?
    let draftReplyToMessageID: String?

    init(telegram: TelegramChat?, crm: CRMChatRecord, hasOpenTask: Bool = false) {
        id = String(crm.telegramID)
        title = telegram?.title ?? crm.title
        username = telegram?.username ?? crm.username
        avatarFileID = telegram?.avatarFileID.map(String.init)
        preview = telegram?.lastMessagePreview.isEmpty == false ? telegram!.lastMessagePreview : crm.preview
        lastMessageAt = telegram?.lastMessageAt ?? crm.lastMessageAt
        unreadCount = telegram?.unreadCount ?? crm.unreadCount
        pinned = telegram?.isPinned ?? false
        telegramArchived = telegram?.isTelegramArchived ?? false
        kind = telegram?.kind.rawValue ?? crm.kind
        visibility = crm.visibility
        visibilitySource = crm.visibilitySource
        statusID = crm.statusID
        projectID = crm.projectID
        projectTitle = crm.projectTitle
        additionalProjectIDs = crm.additionalProjectIDs
        priority = crm.priority
        isArchived = crm.isArchived
        note = crm.noteText
        nextAction = crm.nextAction
        nextActionDueAt = crm.nextActionDueAt
        tariffName = crm.tariffName
        tariffPrice = crm.tariffPrice
        tariffPeriod = crm.tariffPeriod
        mcp = crm.mcp
        agentProject = crm.agentProject
        migratedFromChatID = crm.migratedFrom
        tagIDs = crm.tagIDs
        labelIDs = crm.labelIDs
        tagNames = crm.tagNames
        labelNames = crm.labelNames
        isFocusPinned = crm.isFocusPinned
        isNoteFocusPinned = crm.isNoteFocusPinned
        detectedProjectName = crm.detectedProjectName
        hasNote = crm.trimmedNote.isEmpty == false
        hasNextAction = crm.nextAction.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
            || crm.nextActionDueAt != nil
        self.hasOpenTask = hasOpenTask
        hasScheduledMessages = telegram?.hasScheduledMessages ?? false

        let telegramDraft = telegram?.draftText ?? ""
        draftText = telegramDraft.isEmpty ? nil : telegramDraft
        draftReplyToMessageID = telegram?.draftReplyToMessageID.map(String.init)
    }
}

/// Telegram's own view of the open conversation, for the chat header.
/// Everything here is reported by TDLib; nothing is guessed when Telegram
/// keeps it private.
struct ChatDetailsDTO: Codable, Sendable {
    let chatID: String
    /// "online" / "recently" / "lastWeek" / "lastMonth" / "lastSeen" / "offline" / nil.
    let presence: String?
    /// A ready sentence for `lastSeen`, or nil when Telegram hides it.
    let lastSeenAt: Date?
    let memberCount: Int?
    let onlineMemberCount: Int?
    let bio: String?
    let isVerified: Bool
    let canSendMessages: Bool
    let canReactToMessages: Bool?
    let availableReactions: [String]
}

struct ChatParticipantDTO: Codable, Identifiable, Sendable {
    let id: String
    let name: String
    let username: String?
    let avatarFileID: String?
    let isBot: Bool
}

// MARK: - Сообщения

struct MediaDTO: Codable, Sendable {
    let kind: String
    let fileID: String?
    let name: String?
    let mimeType: String?
    let width: Int?
    let height: Int?
    let duration: Double?
    let waveform: [Int]?
    /// Bytes Telegram expects the file to have, when it says. Lets a document
    /// card show its size before anything has been downloaded.
    var size: Int64? = nil
    /// Photos: the largest rendition, for the full-screen viewer. `fileID` is
    /// the bubble-sized one.
    var fullFileID: String? = nil
    /// Voice notes and video notes: Telegram's speech-to-text (Premium).
    /// `transcriptState` is pending | text | error.
    var transcript: String? = nil
    var transcriptState: String? = nil
    var transcriptError: String? = nil

    /// Telegram stores voice-note waveform as bit-packed 5-bit samples.
    /// Convert it once on the server so the browser receives ordinary
    /// amplitude values in the 0...31 range.
    private static func unpackVoiceWaveform(
        _ packed: [UInt8]
    ) -> [Int]? {
        guard !packed.isEmpty else {
            return nil
        }

        let sampleCount = packed.count * 8 / 5

        guard sampleCount > 0 else {
            return nil
        }

        var samples: [Int] = []
        samples.reserveCapacity(sampleCount)

        for index in 0..<sampleCount {
            let bitIndex = index * 5
            let byteIndex = bitIndex / 8
            let bitOffset = bitIndex % 8

            guard byteIndex < packed.count else {
                break
            }

            var value =
                Int(packed[byteIndex]) >> bitOffset

            let bitsInFirstByte = 8 - bitOffset

            if bitsInFirstByte < 5,
               byteIndex + 1 < packed.count {
                value |=
                    Int(packed[byteIndex + 1])
                    << bitsInFirstByte
            }

            samples.append(value & 0x1F)
        }

        guard !samples.isEmpty else {
            return nil
        }

        // Don't make the JSON unnecessarily large.
        // Preserve peaks when reducing a long Telegram waveform.
        let targetCount = 96

        guard samples.count > targetCount else {
            return samples
        }

        return (0..<targetCount).map { index in
            let start =
                index * samples.count / targetCount

            let rawEnd =
                (index + 1) * samples.count / targetCount

            let end = max(
                start + 1,
                min(rawEnd, samples.count)
            )

            return samples[start..<end].max() ?? 0
        }
    }

    static func from(_ media: TelegramMessageMedia?) -> MediaDTO? {
        guard let media else { return nil }
        switch media {
        case .photo(let photo):
            let size = photo.previewFile.flatMap { file in photo.sizes.first { $0.file.id == file.id } }
            return MediaDTO(kind: "photo", fileID: photo.previewFile.map { String($0.id) }, name: "Фото",
                            mimeType: "image/jpeg", width: size?.width, height: size?.height, duration: nil, waveform: nil,
                            fullFileID: photo.displayFile.map { String($0.id) })
        case .video(let video):
            return MediaDTO(kind: "video", fileID: String(video.file.id), name: video.file.name,
                            mimeType: video.file.mimeType, width: video.width, height: video.height, duration: video.duration, waveform: nil)
        case .videoNote(let video):
            return MediaDTO(kind: "videoNote", fileID: String(video.file.id), name: "Видеосообщение",
                            mimeType: "video/mp4", width: video.length, height: video.length, duration: video.duration, waveform: nil,
                            transcript: video.transcript?.text, transcriptState: video.transcript?.state.rawValue, transcriptError: video.transcript?.error)
        case .voice(let voice):
            return MediaDTO(kind: "voice", fileID: String(voice.file.id), name: "Голосовое сообщение",
                            mimeType: "audio/ogg", width: nil, height: nil, duration: voice.duration,
                            waveform: unpackVoiceWaveform(voice.waveform),
                            transcript: voice.transcript?.text, transcriptState: voice.transcript?.state.rawValue, transcriptError: voice.transcript?.error)
        case .document(let document):
            return MediaDTO(kind: "document", fileID: String(document.file.id), name: document.fileName,
                            mimeType: document.mimeType, width: nil, height: nil, duration: nil, waveform: nil,
                            size: document.file.expectedSize > 0 ? document.file.expectedSize : nil)
        case .call(let call):
            return MediaDTO(kind: "call", fileID: nil, name: "Звонок",
                            mimeType: nil, width: nil, height: nil, duration: call.duration, waveform: nil)
        case .unsupported(let label):
            return MediaDTO(kind: "unsupported", fileID: nil, name: label,
                            mimeType: nil, width: nil, height: nil, duration: nil, waveform: nil)
        }
    }
}

struct MessageDTO: Codable, Identifiable, Sendable {
    // Generic media labels belong in chat previews, not below an attachment.
    private static func visibleText(for message: TelegramMessage) -> String {
        guard let media = message.media else { return message.text }

        let label: String
        switch media {
        case .photo: label = "Фото"
        case .video: label = "Видео"
        case .voice: label = "Голосовое сообщение"
        case .document(let document): label = document.mimeType.lowercased().hasPrefix("audio/") ? "Аудио" : "Файл"
        default: return message.text
        }

        if message.text == label { return "" }

        let prefix = label + ": "
        if message.text.hasPrefix(prefix) {
            return String(message.text.dropFirst(prefix.count))
        }
        return message.text
    }
    let id: String
    let chatID: String
    let text: String
    let date: Date
    let isOutgoing: Bool
    let sendingState: String
    let replyToMessageID: String?
    let replyToChatID: String?
    let replyQuote: String?
    let senderID: String?
    /// Set only when the sender is a person, so a click on the name can open
    /// a private chat. A channel posting in a group has no such chat.
    let senderUserID: String?
    let senderName: String?
    /// @-mentions in `text`, in UTF-16 offsets (the browser's own string units).
    let mentions: [MentionDTO]
    /// The signed-in user is mentioned by name or @username in this message.
    let mentionsMe: Bool
    let media: MediaDTO?
    let mediaAlbumID: String?
    let reactions: [ReactionDTO]
    let replyMarkup: ReplyMarkupDTO?
    /// A membership or title event, already written as a sentence. Such a
    /// message is drawn as a light centred line, not as a bubble.
    let serviceText: String?
    /// Who this was originally from, when it was forwarded here.
    let forwardedFrom: String?
    let editedAt: Date?
    /// Only ever what TDLib reported. `nil` means "not asked yet".
    let canBeEdited: Bool?
    let canBeDeletedForSelf: Bool?
    let canBeDeletedForAll: Bool?

    init(_ message: TelegramMessage, senderName: String? = nil, serviceText: String? = nil, forwardedFrom: String? = nil,
         me: TelegramIdentity? = nil) {
        id = String(message.id)
        chatID = String(message.chatID)
        text = Self.visibleText(for: message)
        senderUserID = message.senderUserID.map(String.init)
        let found = MentionDTO.mentions(in: message, visibleText: Self.visibleText(for: message))
        mentions = found
        mentionsMe = me.map { identity in found.contains { identity.isMentioned(by: $0) } } ?? false
        date = message.date
        isOutgoing = message.isOutgoing
        switch message.sendingState {
        case .sent: sendingState = "sent"
        case .sending: sendingState = "sending"
        case .failed(let reason): sendingState = "failed:\(reason)"
        }
        replyToMessageID = message.replyToMessageID.map(String.init)
        replyToChatID = message.replyToChatID.map(String.init)
        replyQuote = message.replyQuote?.text.text
        senderID = message.senderUserID.map(String.init) ?? message.senderChatID.map(String.init)
        self.senderName = senderName ?? message.authorSignature
        media = MediaDTO.from(message.media)
        mediaAlbumID = message.mediaAlbumID.map(String.init)
        reactions = message.reactions.map(ReactionDTO.init)
        replyMarkup = message.replyMarkup.map(ReplyMarkupDTO.init)
        self.serviceText = serviceText
        self.forwardedFrom = forwardedFrom
        editedAt = message.editDate
        canBeEdited = message.capabilities?.canBeEdited
        canBeDeletedForSelf = message.capabilities?.canBeDeletedOnlyForSelf
        canBeDeletedForAll = message.capabilities?.canBeDeletedForAllUsers
    }
}

struct ReactionDTO: Codable, Sendable {
    let key: String
    /// The exact TDLib spelling. `key` is allowed to carry a display selector.
    let value: String?
    let count: Int
    let isChosen: Bool

    init(_ reaction: TelegramMessageReaction) {
        key = reaction.type.displayEmoji
        if case .emoji(let emoji) = reaction.type {
            value = emoji
        } else {
            value = nil
        }
        count = reaction.count
        isChosen = reaction.isChosen
    }
}

struct MessagePageDTO: Codable, Sendable {
    let chatID: String
    let messages: [MessageDTO]
    let hasOlder: Bool
    let hasNewer: Bool
    let oldestID: String?
    let newestID: String?
}

// MARK: - Каталог CRM

struct CRMFolderDTO: Codable, Identifiable, Sendable {
    let id: String
    let title: String
    let color: String
    let sortOrder: Int
    let parentID: String?
    let isFocusPinned: Bool
    let statusIDs: [String]
    /// Chats filed anywhere under this folder, subfolders included.
    let chatCount: Int
    let unreadCount: Int
}

struct CRMStatusDTO: Codable, Identifiable, Sendable {
    let id: String
    let title: String
    let color: String
    let sortOrder: Int
    let role: String
    let isSystem: Bool
    let isHidden: Bool
    let chatCount: Int
}

struct CRMVocabularyDTO: Codable, Identifiable, Sendable {
    let id: String
    let title: String
    let color: String
    let sortOrder: Int
    let chatCount: Int
}

/// Counts for the fixed sidebar destinations.
struct CRMLaneCountsDTO: Codable, Sendable {
    let working: Int
    let unread: Int
    let waiting: Int
    let archived: Int
    let unsorted: Int
    let excluded: Int
    let focusPinned: Int
}

/// Everything the navigation layer needs in one request: the vocabulary the
/// user can edit, plus how many chats each entry currently holds.
struct CRMCatalogDTO: Codable, Sendable {
    let folders: [CRMFolderDTO]
    let statuses: [CRMStatusDTO]
    let tags: [CRMVocabularyDTO]
    let labels: [CRMVocabularyDTO]
    let lanes: CRMLaneCountsDTO
}

struct ChatContextDTO: Codable, Sendable {
    let chat: ChatDTO
    let catalog: CRMCatalogDTO
    let tasks: [TaskDTO]
    let details: ChatDetailsDTO?
}

struct TaskDTO: Codable, Identifiable, Sendable {
    let id: String
    let title: String
    let dueDate: Date?
    let isCompleted: Bool
    let chatID: String?
    let chatTitle: String?
    let hasExplicitTime: Bool
    let note: String
    let priority: String
    let createdAt: Date?
    let completedAt: Date?

    init(_ record: CRMTaskRecord, chatTitle: String? = nil) {
        id = record.id
        title = record.title
        dueDate = record.dueDate
        isCompleted = record.isCompleted
        hasExplicitTime = record.hasExplicitTime
        note = record.note
        priority = record.priority.rawValue
        createdAt = record.createdAt
        completedAt = record.completedAt
        chatID = record.telegramChatID.map(String.init)
        self.chatTitle = chatTitle
    }
}

struct ClientAccessDTO: Codable, Identifiable, Sendable {
    let id: String
    let title: String
    let login: String
    let url: String
    let note: String
    let hasPassword: Bool

    init(_ record: CRMClientAccessRecord, hasPassword: Bool) {
        id = record.id
        title = record.title
        login = record.login
        url = record.url
        note = record.note
        self.hasPassword = hasPassword
    }
}

struct ProjectAccessDTO: Codable, Identifiable, Sendable {
    let id: String
    let projectID: String
    let title: String
    let sourceName: String
    let login: String
    let hasPassword: Bool
    let lastImportedAt: Date?

    init(_ record: CRMProjectAccessRecord, hasPassword: Bool) {
        id = record.id
        projectID = record.projectID
        title = record.title
        sourceName = "Импорт вручную"
        login = record.login
        self.hasPassword = hasPassword
        lastImportedAt = record.lastSyncedAt
    }
}

struct ProjectAccessImportRowInput: Decodable, Sendable {
    let projectID: String?
    let chatID: String?
    let chatTitle: String?
    let title: String?
    let login: String
    let password: String?
}

struct ProjectAccessImportIssueDTO: Codable, Sendable {
    let rowNumber: Int
    let reason: String
}

struct ProjectAccessImportResultDTO: Codable, Sendable {
    let created: Int
    let updated: Int
    let unchanged: Int
    let failed: Int
    let issues: [ProjectAccessImportIssueDTO]
}

struct ProjectAccessImportInput: Decodable, Sendable {
    let rows: [ProjectAccessImportRowInput]
}

struct UsefulLinkDTO: Codable, Identifiable, Sendable {
    let id: String
    let title: String
    let url: String

    init(_ record: CRMUsefulLinkRecord) {
        id = record.id
        title = record.title
        url = record.url
    }
}

struct FocusLinkDTO: Codable, Identifiable, Sendable {
    let id: String
    let title: String
    let url: String

    init(_ link: CRMFocusLink) {
        id = link.id
        title = link.title
        url = link.url
    }
}

struct FocusLinkInput: Decodable, Sendable {
    var title: String?
    var url: String?
    var sortOrder: Int?
}

struct SecretValueDTO: Codable, Sendable {
    let value: String
}

// MARK: - Фокус

struct FocusAttentionDTO: Codable, Identifiable, Sendable {
    let id: String
    let chatID: String?
    let title: String
    let detail: String?
    /// Raw kinds plus the wording, so the browser does not re-invent either.
    let kinds: [String]
    let kindTitles: [String]
}

struct FocusPinDTO: Codable, Identifiable, Sendable {
    let id: String
    let kind: String
    let objectID: String
    let title: String
}

struct FocusNoteDTO: Codable, Identifiable, Sendable {
    let id: String
    let kind: String
    let chatID: String?
    let chatTitle: String?
    let title: String?
    let text: String
    let updatedAt: Date?

    init(
        id: String,
        kind: String,
        chatID: String?,
        chatTitle: String?,
        title: String? = nil,
        text: String,
        updatedAt: Date?
    ) {
        self.id = id
        self.kind = kind
        self.chatID = chatID
        self.chatTitle = chatTitle
        self.title = title
        self.text = text
        self.updatedAt = updatedAt
    }

    init(_ note: CRMFocusWorkspaceNote) {
        id = note.id
        kind = "workspace"
        chatID = nil
        chatTitle = nil
        title = note.title
        text = note.text
        updatedAt = note.updatedAt
    }
}

struct FocusNoteInput: Decodable, Sendable {
    let title: String
    let text: String
}

struct ClientAccessInput: Decodable, Sendable {
    var title: String?
    var login: String?
    var password: String?
    var clearPassword: Bool?
    var url: String?
    var note: String?
}

struct UsefulLinkInput: Decodable, Sendable {
    var title: String?
    var url: String?
}

struct ScheduledMessageDTO: Codable, Identifiable, Sendable {
    let id: String
    let chatID: String
    let chatTitle: String
    let text: String
    let scheduledFor: Date
}

struct FocusDTO: Codable, Sendable {
    let unreadCount: Int
    let workingChats: Int
    let attentionCount: Int
    let todayChats: [ChatDTO]
    let attention: [FocusAttentionDTO]
    let pins: [FocusPinDTO]
    let pinnedChats: [ChatDTO]
    let notes: [FocusNoteDTO]
    let workspaceNotes: [FocusNoteDTO]
    let todayTasks: [TaskDTO]
    let openTasks: [TaskDTO]
    let scheduledMessages: [ScheduledMessageDTO]
    /// Each working client's "next action", so it is planned in the card's
    /// task panel and still visible in Focus.
    var nextActions: [FocusNextActionDTO] = []
}

struct FocusNextActionDTO: Codable, Sendable, Equatable {
    let chatID: String
    let chatTitle: String
    let text: String
    let dueAt: Date?

    /// Working (included, not archived) chats with a written next action,
    /// dated ones first by due date, then the undated ones by title.
    static func list(from records: [CRMChatRecord], title: (CRMChatRecord) -> String = \.title) -> [FocusNextActionDTO] {
        records
            .filter { $0.visibility == "included" && $0.isArchived == false }
            .compactMap { record -> FocusNextActionDTO? in
                let text = record.nextAction.trimmingCharacters(in: .whitespacesAndNewlines)
                guard text.isEmpty == false else { return nil }
                return FocusNextActionDTO(chatID: String(record.telegramID), chatTitle: title(record),
                                          text: text, dueAt: record.nextActionDueAt)
            }
            .sorted { lhs, rhs in
                switch (lhs.dueAt, rhs.dueAt) {
                case let (left?, right?) where left != right: return left < right
                case (.some, nil): return true
                case (nil, .some): return false
                default: return lhs.chatTitle.localizedCaseInsensitiveCompare(rhs.chatTitle) == .orderedAscending
                }
            }
    }
}

// MARK: - Входные данные

struct CRMUpdateInput: Decodable, Sendable {
    var statusID: String?
    var projectID: String?
    var clearProject: Bool?
    var additionalProjectIDs: [String]?
    var visibility: String?
    var priority: String?
    var isArchived: Bool?
    var note: String?
    var nextAction: String?
    var tariffName: String?
    var tariffPrice: String?
    var tariffPeriod: String?
    var mcp: String?
    var agentProject: String?
    var nextActionDueAt: Date?
    var clearNextActionDueAt: Bool?
    var isFocusPinned: Bool?
    var isNoteFocusPinned: Bool?
    var tagIDs: [String]?
    var labelIDs: [String]?
    var tagNames: [String]?
    var labelNames: [String]?
}

struct VisibilityInput: Decodable, Sendable {
    let visibility: String
    let chatIDs: [String]
}

struct FolderInput: Decodable, Sendable {
    var title: String?
    var color: String?
    var parentID: String?
    var clearParent: Bool?
    var isFocusPinned: Bool?
    var statusIDs: [String]?
}

struct ReorderInput: Decodable, Sendable {
    let ids: [String]
}

struct StatusInput: Decodable, Sendable {
    var title: String?
    var color: String?
    var isHidden: Bool?
    /// Where the chats of a deleted status go. Defaults to «Без статуса».
    var replacementID: String?
}

struct VocabularyInput: Decodable, Sendable {
    var title: String?
    var color: String?
}

struct CreateTaskInput: Decodable, Sendable {
    let title: String
    let dueDate: Date?
    var hasExplicitTime: Bool?
    var note: String?
    var priority: CRMTaskPriority?
}

struct UpdateTaskInput: Decodable, Sendable {
    var title: String?
    var dueDate: Date?
    var clearDueDate: Bool?
    var toggle: Bool?
    var hasExplicitTime: Bool?
    var note: String?
    var priority: CRMTaskPriority?
}

struct SendMessageInput: Decodable, Sendable {
    let text: String
    let replyToMessageID: String?
    let scheduledFor: String?
    /// People mentioned by name rather than by @username.
    let mentions: [MentionInput]?
    /// The quoted part of the message being answered, and where it starts in it (UTF-16).
    var replyQuote: String?
    var replyQuotePosition: Int?
}


struct DraftInput: Decodable, Sendable {
    let text: String
    let replyToMessageID: String?
}

struct SendAlbumFileInput: Decodable, Sendable {
    let fileName: String
    let mimeType: String
    let dataBase64: String
}

struct SendAlbumInput: Decodable, Sendable {
    let files: [SendAlbumFileInput]
    let caption: String?
    let replyToMessageID: String?
    /// Send every file as a document, which Telegram does not recompress.
    let asFile: Bool?
}

struct SendMediaInput: Decodable, Sendable {
    let fileName: String
    let mimeType: String
    let dataBase64: String
    let caption: String?
    let replyToMessageID: String?
    let asVideoNote: Bool?
    let duration: Int?
    /// Photos and videos go as a document: original bytes, no compression.
    let asFile: Bool?
    /// A recording from the microphone: sent as a voice message, not as an audio file.
    let asVoice: Bool?
}

struct EditMessageInput: Decodable, Sendable {
    let text: String
}

struct EditScheduledMessageInput: Decodable, Sendable {
    let scheduledFor: String
}

struct DeleteMessageInput: Decodable, Sendable {
    /// `true` removes it for everyone, and is only offered when TDLib said so.
    let revoke: Bool
}

struct DeleteMessagesInput: Decodable, Sendable {
    let messageIDs: [String]
    /// Also delete for the other participants.
    var revoke: Bool?
}

struct ForwardMessagesInput: Decodable, Sendable {
    let destinationChatID: String
    let messageIDs: [String]
    /// Sent to the destination just before the forwarded messages.
    var comment: String?
    /// Forward without the "Переслано от" header.
    var hideAuthor: Bool?
}

struct ReplyInput: Decodable, Sendable {
    let chatID: String
    let text: String
}

struct ReactionInput: Decodable, Sendable {
    let emoji: String
    let isChosen: Bool
}

// MARK: - События

struct ServerEvent: Codable, Sendable {
    let type: String
    let chatID: String?
    let chat: ChatDTO?
    let message: MessageDTO?
    let previousMessageID: String?
    let messageID: String?
    let unreadCount: Int?
    let details: ChatDetailsDTO?
    /// Who is typing, for `chat.typing`. Absent means "somebody".
    let actor: String?
    /// Download state of one Telegram file, for `media.progress`.
    let file: FileProgressDTO?
    /// A new mention of the signed-in user, for `mention.created`.
    let mention: MentionFeedItemDTO?

    init(type: String, chatID: String? = nil, chat: ChatDTO? = nil, message: MessageDTO? = nil,
         previousMessageID: String? = nil, messageID: String? = nil, unreadCount: Int? = nil, details: ChatDetailsDTO? = nil,
         actor: String? = nil, file: FileProgressDTO? = nil, mention: MentionFeedItemDTO? = nil) {
        self.type = type
        self.chatID = chatID
        self.chat = chat
        self.message = message
        self.previousMessageID = previousMessageID
        self.messageID = messageID
        self.unreadCount = unreadCount
        self.details = details
        self.actor = actor
        self.file = file
        self.mention = mention
    }
}

/// The signed-in Telegram account, as far as mentions are concerned.
struct TelegramIdentity: Sendable, Equatable {
    let userID: Int64
    let username: String?

    func isMentioned(by mention: MentionDTO) -> Bool {
        if let id = mention.userID, id == String(userID) { return true }
        guard let mentioned = mention.username?.lowercased(), let username = username?.lowercased() else { return false }
        return mentioned == username
    }
}

/// One @-mention inside a message's text.
///
/// `@username` mentions are written into the text by Telegram itself;
/// mentions of people without a username carry their user id instead. Both
/// arrive as TDLib entities, and both are kept as ranges so the browser can
/// make exactly those characters clickable.
struct MentionDTO: Codable, Sendable, Equatable {
    let offset: Int
    let length: Int
    let userID: String?
    let username: String?

    static func mentions(in message: TelegramMessage, visibleText: String) -> [MentionDTO] {
        let source = message.text as NSString
        // `visibleText` can drop a leading media label ("Файл: …"); entity
        // offsets are against the original text, so move them by that much.
        let shift: Int
        if visibleText == message.text { shift = 0 }
        else if message.text.hasSuffix(visibleText) { shift = source.length - (visibleText as NSString).length }
        else { return [] }

        return message.entities.compactMap { entity in
            let start = entity.offset - shift
            guard start >= 0, entity.offset + entity.length <= source.length else { return nil }
            switch entity.type {
            case "textEntityTypeMention":
                let raw = source.substring(with: NSRange(location: entity.offset, length: entity.length))
                let username = raw.hasPrefix("@") ? String(raw.dropFirst()) : raw
                guard username.isEmpty == false else { return nil }
                return MentionDTO(offset: start, length: entity.length, userID: nil, username: username)
            case "textEntityTypeMentionName":
                guard let userID = entity.parameters.first(where: { $0.name == "user_id" })?.value else { return nil }
                return MentionDTO(offset: start, length: entity.length, userID: userID, username: nil)
            default:
                return nil
            }
        }
    }
}

/// A message where the signed-in user was mentioned, for the Focus feed.
struct MentionFeedItemDTO: Codable, Sendable, Identifiable {
    let id: String
    let chatID: String
    let chatTitle: String
    let chatAvatarFileID: String?
    let messageID: String
    let senderUserID: String?
    let senderName: String?
    let text: String
    let mentions: [MentionDTO]
    let date: Date
    /// Telegram still counts this mention as unread.
    let isUnread: Bool
    /// "mention" — named with @ or by name; "reply" — a reply to your message,
    /// which Telegram files under mentions as well.
    let kind: String
}

/// Who a mention in the composer points at, in UTF-16 offsets of the text.
struct MentionInput: Decodable, Sendable {
    let offset: Int
    let length: Int
    let userID: String
}

/// Where a Telegram file stands on this machine. Only TDLib's own numbers:
/// a size of 0 means Telegram has not said how big the file is yet.
struct FileProgressDTO: Codable, Sendable {
    let fileID: String
    let size: Int64
    let downloadedSize: Int64
    let isDownloading: Bool
    let isDownloaded: Bool
    let canBeDownloaded: Bool

    init(_ file: TelegramMediaFile) {
        fileID = String(file.id)
        size = file.expectedSize
        downloadedSize = file.downloadedSize
        isDownloading = file.isDownloading
        isDownloaded = file.isDownloaded
        canBeDownloaded = file.canBeDownloaded
    }
}

struct HealthDTO: Codable, Sendable {
    let status: String
}

struct HistoryDiagnosticsDTO: Codable, Sendable {
    let chatID: String
    let requestCount: Int
    let requestedLimit: Int
    let rawMessageCount: Int
    let mappedMessageCount: Int
    let apiMessageCount: Int
    let contentTypes: [String: Int]
    let oldestID: String?
    let newestID: String?
    let requests: [HistoryRequestDiagnosticsDTO]
}

struct HistoryRequestDiagnosticsDTO: Codable, Sendable {
    let phase: String
    let cursor: String
    let offset: Int
    let onlyLocal: Bool
    let rawMessageCount: Int
    let mappedMessageCount: Int
    let oldestID: String?
    let newestID: String?
}

/// An emoji reaction keeps its TDLib spelling separate from its rendered form.
struct ReactionOptionDTO: Codable, Sendable {
    let value: String
    let emoji: String

    init(_ reaction: TelegramReactionType) {
        guard case .emoji(let value) = reaction else {
            preconditionFailure("Only standard emoji reactions can be rendered by the web picker.")
        }
        self.value = value
        emoji = reaction.displayEmoji
    }
}

struct ReplyMarkupButtonDTO: Codable, Sendable {
    let text: String
    /// text, url, callback, webApp, switchInline, loginUrl, copyText, phone, location, poll, unsupported
    let type: String
    let value: String?
}

struct ReplyMarkupDTO: Codable, Sendable {
    /// inline, keyboard, remove, forceReply
    let kind: String
    let rows: [[ReplyMarkupButtonDTO]]
    let placeholder: String?
    let oneTime: Bool
    let persistent: Bool

    init(_ markup: TelegramReplyMarkup) {
        kind = markup.kind.rawValue
        placeholder = markup.placeholder
        oneTime = markup.oneTime
        persistent = markup.persistent
        rows = markup.rows.map { row in
            row.map { button in
                switch button.action {
                case .text: ReplyMarkupButtonDTO(text: button.text, type: "text", value: nil)
                case .url(let value): ReplyMarkupButtonDTO(text: button.text, type: "url", value: value)
                case .callback(let value): ReplyMarkupButtonDTO(text: button.text, type: "callback", value: value)
                case .webApp(let value): ReplyMarkupButtonDTO(text: button.text, type: "webApp", value: value)
                case .switchInline(let value): ReplyMarkupButtonDTO(text: button.text, type: "switchInline", value: value)
                case .loginURL(let value): ReplyMarkupButtonDTO(text: button.text, type: "loginUrl", value: value)
                case .copyText(let value): ReplyMarkupButtonDTO(text: button.text, type: "copyText", value: value)
                case .requestPhone: ReplyMarkupButtonDTO(text: button.text, type: "phone", value: nil)
                case .requestLocation: ReplyMarkupButtonDTO(text: button.text, type: "location", value: nil)
                case .requestPoll: ReplyMarkupButtonDTO(text: button.text, type: "poll", value: nil)
                case .unsupported: ReplyMarkupButtonDTO(text: button.text, type: "unsupported", value: nil)
                }
            }
        }
    }
}

struct PinnedMessagesDTO: Codable, Sendable {
    let messages: [MessageDTO]
}

struct SharedPageDTO: Codable, Sendable {
    let messages: [MessageDTO]
    let nextCursor: String?
    let total: Int
}

struct SharedCountsDTO: Codable, Sendable {
    let media: Int
    let files: Int
    let music: Int
    let voice: Int
    let links: Int
    let gifs: Int
    /// Groups in common; only for a private chat with a person.
    let groups: Int?
}

struct CommonGroupDTO: Codable, Sendable {
    let id: String
    let title: String
    let avatarFileID: String?
}

struct CommonGroupsDTO: Codable, Sendable {
    let groups: [CommonGroupDTO]
}
