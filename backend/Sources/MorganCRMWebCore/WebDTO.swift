import Foundation

struct AuthorizationDTO: Codable, Sendable {
    var state: String
    var prompt: String?
    var hint: String?
    var error: String?
    var credentialsConfigured: Bool
    var accountName: String?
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
                            mimeType: "image/jpeg", width: size?.width, height: size?.height, duration: nil, waveform: nil)
        case .video(let video):
            return MediaDTO(kind: "video", fileID: String(video.file.id), name: video.file.name,
                            mimeType: video.file.mimeType, width: video.width, height: video.height, duration: video.duration, waveform: nil)
        case .videoNote(let video):
            return MediaDTO(kind: "videoNote", fileID: String(video.file.id), name: "Видеосообщение",
                            mimeType: "video/mp4", width: video.length, height: video.length, duration: video.duration, waveform: nil)
        case .voice(let voice):
            return MediaDTO(kind: "voice", fileID: String(voice.file.id), name: "Голосовое сообщение",
                            mimeType: "audio/ogg", width: nil, height: nil, duration: voice.duration,
                            waveform: unpackVoiceWaveform(voice.waveform))
        case .document(let document):
            return MediaDTO(kind: "document", fileID: String(document.file.id), name: document.fileName,
                            mimeType: document.mimeType, width: nil, height: nil, duration: nil, waveform: nil)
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
        case .document: label = "Файл"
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
    let senderName: String?
    let media: MediaDTO?
    let mediaAlbumID: String?
    let reactions: [ReactionDTO]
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

    init(_ message: TelegramMessage, senderName: String? = nil, serviceText: String? = nil, forwardedFrom: String? = nil) {
        id = String(message.id)
        chatID = String(message.chatID)
        text = Self.visibleText(for: message)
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

    init(_ record: CRMTaskRecord, chatTitle: String? = nil) {
        id = record.id
        title = record.title
        dueDate = record.dueDate
        isCompleted = record.isCompleted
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
}

struct UpdateTaskInput: Decodable, Sendable {
    var title: String?
    var dueDate: Date?
    var clearDueDate: Bool?
    var toggle: Bool?
}

struct SendMessageInput: Decodable, Sendable {
    let text: String
    let replyToMessageID: String?
    let scheduledFor: String?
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
}

struct SendMediaInput: Decodable, Sendable {
    let fileName: String
    let mimeType: String
    let dataBase64: String
    let caption: String?
    let replyToMessageID: String?
    let asVideoNote: Bool?
    let duration: Int?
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

struct ForwardMessagesInput: Decodable, Sendable {
    let destinationChatID: String
    let messageIDs: [String]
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

    init(type: String, chatID: String? = nil, chat: ChatDTO? = nil, message: MessageDTO? = nil,
         previousMessageID: String? = nil, messageID: String? = nil, unreadCount: Int? = nil, details: ChatDetailsDTO? = nil,
         actor: String? = nil) {
        self.type = type
        self.chatID = chatID
        self.chat = chat
        self.message = message
        self.previousMessageID = previousMessageID
        self.messageID = messageID
        self.unreadCount = unreadCount
        self.details = details
        self.actor = actor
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
