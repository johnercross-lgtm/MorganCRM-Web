import Foundation

struct TelegramChat: Identifiable, Equatable {
    let id: Int64
    var title: String
    var username: String?
    /// Telegram's small chat photo, served through the existing authenticated media route.
    var avatarFileID: Int?
    var lastMessagePreview: String
    var lastMessageAt: Date?
    var unreadCount: Int
    /// TDLib's inbox cursor, when the chat object carries it. The unread count
    /// remains the badge source; this cursor is retained for read-path
    /// diagnostics and stale-snapshot protection.
    var lastReadInboxMessageID: Int64? = nil
    /// Order inside `chatListMain`. `0` means the chat is not in the main list.
    var positionOrder: Int64
    var isPinned: Bool
    /// `true` when Telegram itself keeps the chat in the archive list.
    var isTelegramArchived: Bool
    /// Resolved by `TelegramService`, which is the only place that knows which
    /// user identifiers belong to bots.
    var kind: TelegramChatKind
    /// The peer of a private chat, needed to tell a bot from a person.
    var privateUserID: Int64?
    /// `nil` means TDLib has not supplied the setting yet; the UI fails closed.
    var canReactToMessages: Bool? = nil
    var availableReactions: TelegramChatReactionAvailability? = nil
    /// TDLib's chat metadata is the startup source for scheduled queues. `nil`
    /// means this object did not include the field; false is an explicit empty state.
    var hasScheduledMessages: Bool? = nil
    /// Unread messages in this chat that mention the current user — or reply
    /// to them — as Telegram counts them.
    var unreadMentionCount: Int = 0

    /// Telegram cloud draft for this conversation.
    var draftText: String = ""
    var draftReplyToMessageID: Int64? = nil
    /// Telegram keeps the public @username of a person or a group outside the
    /// chat object; the engine looks it up through this id and stores it above.
    var supergroupID: Int64? = nil

    static func fromChatObject(_ object: [String: Any]) -> TelegramChat? {
        guard let id = object.int64(forKey: "id") else { return nil }

        let lastMessage = object.dictionary(forKey: "last_message")
        let positions = object.array(forKey: "positions")?.compactMap { $0 as? [String: Any] } ?? []
        let mainPosition = positions.first { $0.chatListType == "chatListMain" }
        let archivePosition = positions.first { $0.chatListType == "chatListArchive" }
        let draft = draftFields(from: object.dictionary(forKey: "draft_message"))

        return TelegramChat(
            id: id,
            title: object.string(forKey: "title") ?? "Чат Telegram",
            username: object.dictionary(forKey: "usernames")?.string(forKey: "editable_username")
                ?? object.string(forKey: "username"),
            avatarFileID: object.dictionary(forKey: "photo")?.dictionary(forKey: "small")?.int(forKey: "id"),
            lastMessagePreview: lastMessage?.messagePreview ?? "",
            lastMessageAt: lastMessage?.messageDate,
            unreadCount: object.int(forKey: "unread_count") ?? 0,
            lastReadInboxMessageID: object.int64(forKey: "last_read_inbox_message_id"),
            positionOrder: mainPosition?.int64(forKey: "order") ?? 0,
            isPinned: mainPosition?.bool(forKey: "is_pinned") ?? false,
            isTelegramArchived: mainPosition == nil && archivePosition != nil,
            kind: kind(from: object.dictionary(forKey: "type"), chatID: id),
            privateUserID: object.dictionary(forKey: "type")?.int64(forKey: "user_id"),
            canReactToMessages: object.dictionary(forKey: "permissions")?.bool(forKey: "can_react_to_messages"),
            availableReactions: TelegramChatReactionAvailability.from(object.dictionary(forKey: "available_reactions")),
            hasScheduledMessages: object.bool(forKey: "has_scheduled_messages"),
            unreadMentionCount: object.int(forKey: "unread_mention_count") ?? 0,
            draftText: draft.text,
            draftReplyToMessageID: draft.replyToMessageID,
            supergroupID: object.dictionary(forKey: "type")?.int64(forKey: "supergroup_id")
        )
    }

    private static func draftFields(
        from draft: [String: Any]?
    ) -> (text: String, replyToMessageID: Int64?) {
        guard let draft else {
            return ("", nil)
        }

        let reply = draft.dictionary(forKey: "reply_to")
        let replyToMessageID: Int64?

        if reply?.string(forKey: "@type") == "inputMessageReplyToMessage" {
            replyToMessageID = reply?.int64(forKey: "message_id")
        } else {
            replyToMessageID = nil
        }

        let content = draft.dictionary(forKey: "content")

        guard content?.string(forKey: "@type") == "draftMessageContentText" else {
            return ("", replyToMessageID)
        }

        let text =
            content?
                .dictionary(forKey: "text")?
                .string(forKey: "text")
            ?? ""

        return (text, replyToMessageID)
    }

    func allowsReaction(
        _ reaction: TelegramReactionType,
        isAlreadyChosen: Bool = false,
        chosenReactionCount: Int = 0
    ) -> Bool {
        reactionRefusal(
            reaction,
            isAlreadyChosen: isAlreadyChosen,
            chosenReactionCount: chosenReactionCount
        ) == nil
    }

    /// `nil` means the chat policy has nothing against this reaction.
    func reactionRefusal(
        _ reaction: TelegramReactionType,
        isAlreadyChosen: Bool = false,
        chosenReactionCount: Int = 0
    ) -> TelegramReactionRefusal? {
        guard reaction.isSelectable else { return .notSelectable }
        // Taking a reaction back is always allowed: it is already on the
        // message, whatever the chat allows today.
        if isAlreadyChosen { return nil }
        guard canReactToMessages != false else { return .chatForbidsReactions }

        // Telegram has not said what this chat allows yet. Not knowing is not
        // the same as being refused, and treating it as a refusal silently
        // disabled every reaction: the gate closed before TDLib was ever asked.
        // The server stays the authority — an unwanted reaction comes back as
        // an error rather than being guessed at here.
        guard let availableReactions else { return nil }

        guard availableReactions.allows(reaction) else { return .notInChatList }
        guard chosenReactionCount < availableReactions.maxReactionCount else { return .tooManyChosen }
        return nil
    }

    /// Telegram's own notification account. Its chat is service traffic, never CRM work.
    static let serviceUserID: Int64 = 777_000

    private static func kind(from type: [String: Any]?, chatID: Int64) -> TelegramChatKind {
        guard let type else { return .unknown }
        switch type.string(forKey: "@type") {
        case "chatTypeSupergroup":
            return type.bool(forKey: "is_channel") == true ? .channel : .supergroup
        case "chatTypeBasicGroup":
            return .basicGroup
        case "chatTypePrivate", "chatTypeSecret":
            let userID = type.int64(forKey: "user_id")
            if userID == serviceUserID || chatID == serviceUserID { return .service }
            // Bot-ness is resolved later, once `updateUser` has been seen.
            return .privateChat
        default:
            return .unknown
        }
    }
}

/// Keeps an optimistic read acknowledgement from being overwritten by an
/// older chat snapshot while TDLib processes `viewMessages`.
struct TelegramUnreadReadTracker {
    private var previousUnreadCounts: [Int64: Int] = [:]

    var pendingChatIDs: Set<Int64> { Set(previousUnreadCounts.keys) }

    mutating func beginRead(chatID: Int64, previousUnreadCount: Int) -> Bool {
        guard previousUnreadCount > 0, previousUnreadCounts[chatID] == nil else { return false }
        previousUnreadCounts[chatID] = previousUnreadCount
        return true
    }

    func countFromSnapshot(_ reportedCount: Int, chatID: Int64) -> Int {
        previousUnreadCounts[chatID] == nil ? max(0, reportedCount) : 0
    }

    mutating func acceptAuthoritativeCount(_ reportedCount: Int, chatID: Int64) -> Int {
        previousUnreadCounts.removeValue(forKey: chatID)
        return max(0, reportedCount)
    }

    mutating func restoreAfterFailure(chatID: Int64) -> Int? {
        previousUnreadCounts.removeValue(forKey: chatID)
    }

    mutating func reset() {
        previousUnreadCounts.removeAll(keepingCapacity: false)
    }
}

enum TelegramAuthorizationState: Equatable {
    case notConfigured
    case waitingForTdlibParameters
    case waitingForPhoneNumber
    case waitingForCode(pattern: String?)
    case waitingForPassword(hint: String?)
    case waitingForEmailAddress
    case waitingForEmailCode
    case waitingForOtherDeviceConfirmation(link: String)
    case waitingForRegistration
    case waitingForPremiumPurchase
    case ready
    case loggingOut
    case closing
    case closed
    case unknown(String)

    var title: String {
        switch self {
        case .notConfigured: "Требуется настройка Telegram"
        case .waitingForTdlibParameters: "Подготовка Telegram"
        case .waitingForPhoneNumber: "Нужен номер телефона"
        case .waitingForCode: "Нужен код Telegram"
        case .waitingForPassword: "Нужен пароль 2FA"
        case .waitingForEmailAddress: "Нужен адрес электронной почты"
        case .waitingForEmailCode: "Нужен код из письма"
        case .waitingForOtherDeviceConfirmation: "Подтвердите вход на другом устройстве"
        case .waitingForRegistration: "Требуется регистрация"
        case .waitingForPremiumPurchase: "Требуется Telegram Premium"
        case .ready: "Telegram подключён"
        case .loggingOut: "Выход из аккаунта"
        case .closing: "Завершение сессии Telegram"
        case .closed: "Telegram отключён"
        case .unknown: "Неизвестное состояние Telegram"
        }
    }

    /// `true` while TDLib is shutting down or already shut down.
    var isTerminal: Bool {
        switch self {
        case .closing, .closed, .loggingOut: true
        default: false
        }
    }

    static func from(_ object: [String: Any]) -> TelegramAuthorizationState {
        switch object.string(forKey: "@type") {
        case "authorizationStateWaitTdlibParameters": .waitingForTdlibParameters
        case "authorizationStateWaitPhoneNumber": .waitingForPhoneNumber
        case "authorizationStateWaitCode": .waitingForCode(pattern: object.dictionary(forKey: "code_info")?.string(forKey: "phone_number"))
        case "authorizationStateWaitPassword": .waitingForPassword(hint: object.string(forKey: "password_hint"))
        case "authorizationStateWaitEmailAddress": .waitingForEmailAddress
        case "authorizationStateWaitEmailCode": .waitingForEmailCode
        case "authorizationStateWaitOtherDeviceConfirmation": .waitingForOtherDeviceConfirmation(link: object.string(forKey: "link") ?? "")
        case "authorizationStateWaitRegistration": .waitingForRegistration
        case "authorizationStateWaitPremiumPurchase": .waitingForPremiumPurchase
        case "authorizationStateReady": .ready
        case "authorizationStateLoggingOut": .loggingOut
        case "authorizationStateClosing": .closing
        case "authorizationStateClosed": .closed
        case .some(let value): .unknown(value)
        case .none: .unknown("authorizationStateUnknown")
        }
    }
}

extension Dictionary where Key == String, Value == Any {
    func string(forKey key: String) -> String? {
        self[key] as? String
    }

    func int(forKey key: String) -> Int? {
        if let number = self[key] as? NSNumber { return number.intValue }
        if let string = self[key] as? String { return Int(string) }
        return nil
    }

    func int64(forKey key: String) -> Int64? {
        if let number = self[key] as? NSNumber { return number.int64Value }
        if let string = self[key] as? String { return Int64(string) }
        return nil
    }

    func dictionary(forKey key: String) -> [String: Any]? {
        self[key] as? [String: Any]
    }

    func array(forKey key: String) -> [Any]? {
        self[key] as? [Any]
    }

    func bool(forKey key: String) -> Bool? {
        if let value = self[key] as? Bool { return value }
        if let number = self[key] as? NSNumber { return number.boolValue }
        return nil
    }

    /// `@type` of the nested `list` object of a `chatPosition`.
    var chatListType: String? {
        dictionary(forKey: "list")?.string(forKey: "@type")
    }
}

extension Dictionary where Key == String, Value == Any {
    /// Human readable text for a `MessageContent` object.
    /// TDLib has well over a hundred content types and adds more with every
    /// release, so anything unrecognised falls back to a neutral label rather
    /// than crashing or rendering an empty bubble.
    var messageText: String {
        messageText(isOutgoing: false)
    }

    /// `isOutgoing` only matters to a call, which reads differently from each
    /// end — the same discarded call is "отменённый" for whoever placed it and
    /// "пропущенный" for whoever did not answer.
    func messageText(isOutgoing: Bool) -> String {
        guard let type = string(forKey: "@type") else { return TelegramContentLabel.fallback }

        switch type {
        case "messageText":
            let text = dictionary(forKey: "text")?.string(forKey: "text") ?? ""
            return text.isEmpty ? TelegramContentLabel.fallback : text
        case "messageRichMessage":
            return TelegramFormattedText.fromMessageContent(self)?.text ?? TelegramContentLabel.fallback
        case "messagePhoto": return caption(default: "Фото")
        case "messageVideo": return caption(default: "Видео")
        case "messageVideoNote": return "Видеосообщение"
        case "messageAnimation": return caption(default: "GIF")
        case "messageDocument": return caption(default: "Файл")
        case "messageAudio": return caption(default: "Аудио")
        case "messageVoiceNote": return caption(default: "Голосовое сообщение")
        case "messageSticker":
            let emoji = dictionary(forKey: "sticker")?.string(forKey: "emoji") ?? ""
            return emoji.isEmpty ? "Стикер" : "\(emoji) Стикер"
        case "messageAnimatedEmoji":
            let emoji = string(forKey: "emoji") ?? ""
            return emoji.isEmpty ? "Эмодзи" : emoji
        case "messageLocation": return "Геопозиция"
        case "messageVenue": return "Место"
        case "messageContact": return "Контакт"
        case "messagePoll": return "Опрос"
        case "messageDice": return "Игра"
        case "messageInvoice": return "Счёт"
        case "messageCall":
            guard case .call(let call)? = TelegramMessageMedia.fromContent(self) else { return "Звонок" }
            return TelegramCallSummary.previewText(for: call, isOutgoing: isOutgoing)
        case "messageChatChangeTitle": return "Название чата изменено"
        case "messageChatChangePhoto": return "Фото чата изменено"
        case "messageChatDeletePhoto": return "Фото чата удалено"
        case "messagePinMessage": return "Закреплённое сообщение"
        case "messageChatAddMembers": return "Новый участник"
        case "messageChatDeleteMember": return "Участник вышел"
        case "messageChatJoinByLink": return "Присоединился по ссылке"
        case "messageBasicGroupChatCreate", "messageSupergroupChatCreate": return "Чат создан"
        case "messageUnsupported": return "Сообщение не поддерживается"
        default:
            return TelegramContentLabel.fallback
        }
    }

    /// Preview for a `Message` object (unwraps `content` first).
    var messagePreview: String {
        guard let content = dictionary(forKey: "content") else { return "" }
        return content.messageText(isOutgoing: bool(forKey: "is_outgoing") ?? false)
    }

    var messageDate: Date? {
        guard let date = int(forKey: "date") else { return nil }
        return Date(timeIntervalSince1970: TimeInterval(date))
    }

    private func caption(default label: String) -> String {
        let caption = dictionary(forKey: "caption")?.string(forKey: "text") ?? ""
        return caption.isEmpty ? label : "\(label): \(caption)"
    }
}

enum TelegramContentLabel {
    static let fallback = "Сообщение"
}
