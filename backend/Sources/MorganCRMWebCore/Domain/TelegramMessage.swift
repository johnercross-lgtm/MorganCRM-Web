import Foundation

/// A TDLib `textEntity`. Offsets and lengths use UTF-16 code units, matching
/// `NSRange` and Telegram's wire format.
struct TelegramTextEntity: Equatable, Hashable {
    struct Parameter: Equatable, Hashable {
        let name: String
        let value: String
        let isNumber: Bool
    }

    let offset: Int
    let length: Int
    let type: String
    let parameters: [Parameter]

    init(offset: Int, length: Int, type: String, parameters: [Parameter] = []) {
        self.offset = offset
        self.length = length
        self.type = type
        self.parameters = parameters.sorted { $0.name < $1.name }
    }

    static func from(_ object: [String: Any]) -> TelegramTextEntity? {
        guard let offset = object.int(forKey: "offset"),
              let length = object.int(forKey: "length"), length > 0,
              let typeObject = object.dictionary(forKey: "type"),
              let type = typeObject.string(forKey: "@type") else { return nil }

        let parameters = typeObject
            .filter { $0.key != "@type" }
            .compactMap { key, value -> Parameter? in
                if let number = value as? NSNumber {
                    return Parameter(name: key, value: number.stringValue, isNumber: true)
                }
                guard let string = value as? String else { return nil }
                return Parameter(name: key, value: string, isNumber: false)
            }
        return TelegramTextEntity(offset: offset, length: length, type: type, parameters: parameters)
    }

    var tdlibObject: [String: Any] {
        var typeObject: [String: Any] = ["@type": type]
        for parameter in parameters {
            typeObject[parameter.name] = parameter.isNumber ? (Int64(parameter.value) ?? 0) : parameter.value as Any
        }
        return ["@type": "textEntity", "offset": offset, "length": length, "type": typeObject]
    }
}

/// The TDLib `formattedText` value shared by message text, captions and quotes.
struct TelegramFormattedText: Equatable, Hashable {
    var text: String
    var entities: [TelegramTextEntity]

    init(text: String, entities: [TelegramTextEntity] = []) {
        self.text = text
        self.entities = entities
    }

    static func from(_ object: [String: Any]?) -> TelegramFormattedText? {
        guard let object, let text = object.string(forKey: "text") else { return nil }
        let utf16Length = (text as NSString).length
        let entities = (object.array(forKey: "entities") ?? [])
            .compactMap { $0 as? [String: Any] }
            .compactMap(TelegramTextEntity.from)
            .filter { $0.offset >= 0 && $0.offset <= utf16Length && $0.length <= utf16Length - $0.offset }
        return TelegramFormattedText(text: text, entities: entities)
    }

    static func fromMessageContent(_ content: [String: Any]?) -> TelegramFormattedText? {
        guard let content else { return nil }
        if let text = from(content.dictionary(forKey: "text")) { return text }
        if let text = TelegramRichMessage.plainText(from: content) {
            return TelegramFormattedText(text: text)
        }
        guard let caption = from(content.dictionary(forKey: "caption")), caption.text.isEmpty == false else { return nil }

        // The chat preview adds a media label before the caption. Move its
        // entity offsets by that UTF-16 prefix so the same renderer can show
        // the existing preview text without shifting caption formatting.
        let displayedText = content.messageText
        let prefixLength = (displayedText as NSString).length - (caption.text as NSString).length
        let entities = caption.entities.map {
            TelegramTextEntity(
                offset: prefixLength + $0.offset,
                length: $0.length,
                type: $0.type,
                parameters: $0.parameters
            )
        }
        return TelegramFormattedText(text: displayedText, entities: entities)
    }

    var tdlibObject: [String: Any] {
        [
            "@type": "formattedText",
            "text": text,
            "entities": entities.map(\.tdlibObject)
        ]
    }

    /// Trims only surrounding whitespace and rebases surviving entities.
    func trimmingWhitespace() -> TelegramFormattedText {
        let source = text as NSString
        let nonWhitespace = CharacterSet.whitespacesAndNewlines.inverted
        let first = source.rangeOfCharacter(from: nonWhitespace)
        guard first.location != NSNotFound else { return TelegramFormattedText(text: "") }
        let last = source.rangeOfCharacter(from: nonWhitespace, options: .backwards)
        let range = NSRange(location: first.location, length: NSMaxRange(last) - first.location)
        return sliced(to: range, quoteOnlyEntities: false)
    }

    /// Extracts an exact UTF-16 range for `inputTextQuote`; quote entities are
    /// restricted to the set retained by TDLib in a native reply quote.
    func quote(for range: NSRange) -> TelegramTextQuote? {
        let utf16Length = (text as NSString).length
        guard range.location != NSNotFound, range.length > 0,
              range.location >= 0, NSMaxRange(range) <= utf16Length else { return nil }
        let selected = sliced(to: range, quoteOnlyEntities: true)
        guard selected.text.isEmpty == false else { return nil }
        return TelegramTextQuote(text: selected, position: range.location)
    }

    private func sliced(to range: NSRange, quoteOnlyEntities: Bool) -> TelegramFormattedText {
        let source = text as NSString
        let safeRange = NSIntersectionRange(range, NSRange(location: 0, length: source.length))
        let supportedQuoteEntities: Set<String> = [
            "textEntityTypeBold", "textEntityTypeItalic", "textEntityTypeUnderline",
            "textEntityTypeStrikethrough", "textEntityTypeSpoiler", "textEntityTypeCustomEmoji"
        ]
        let clipped = entities.compactMap { entity -> TelegramTextEntity? in
            guard quoteOnlyEntities == false || supportedQuoteEntities.contains(entity.type) else { return nil }
            let intersection = NSIntersectionRange(
                NSRange(location: entity.offset, length: entity.length), safeRange
            )
            guard intersection.length > 0 else { return nil }
            return TelegramTextEntity(
                offset: intersection.location - safeRange.location,
                length: intersection.length,
                type: entity.type,
                parameters: entity.parameters
            )
        }
        return TelegramFormattedText(
            text: source.substring(with: safeRange),
            entities: clipped
        )
    }
}

/// `messageRichMessage` is TDLib's block-based text representation. It is
/// visually a normal Telegram message, but its text lives in page blocks
/// instead of the legacy `formattedText` field.
private enum TelegramRichMessage {
    static func plainText(from content: [String: Any]) -> String? {
        guard content.string(forKey: "@type") == "messageRichMessage",
              let message = content.dictionary(forKey: "message"),
              let blocks = message.array(forKey: "blocks")
        else {
            return nil
        }

        let text = blocks
            .compactMap { $0 as? [String: Any] }
            .compactMap(blockText)
            .filter { $0.isEmpty == false }
            .joined(separator: "\n\n")
        return text.isEmpty ? nil : text
    }

    private static func blockText(_ block: [String: Any]) -> String? {
        var parts: [String] = []
        for key in ["title", "subtitle", "author", "header", "subheader", "text", "footer", "credit", "caption"] {
            if let value = richText(block.dictionary(forKey: key)), value.isEmpty == false {
                parts.append(value)
            }
        }

        if let label = block.string(forKey: "label"), label.isEmpty == false {
            parts.append(label)
        }
        if let nested = block.array(forKey: "blocks") {
            parts.append(contentsOf: nested.compactMap { ($0 as? [String: Any]).flatMap(blockText) })
        }
        if let items = block.array(forKey: "items") {
            parts.append(contentsOf: items.compactMap { ($0 as? [String: Any]).flatMap(blockText) })
        }

        let text = parts.joined(separator: "\n")
        return text.isEmpty ? nil : text
    }

    private static func richText(_ value: [String: Any]?) -> String? {
        guard let value else { return nil }
        if value.string(forKey: "@type") == "richTextPlain" {
            return value.string(forKey: "text")
        }
        if let text = richText(value.dictionary(forKey: "text")) {
            return text
        }
        if let texts = value.array(forKey: "texts") {
            let text = texts
                .compactMap { ($0 as? [String: Any]).flatMap(richText) }
                .joined()
            return text.isEmpty ? nil : text
        }
        return nil
    }
}

struct TelegramTextQuote: Equatable, Hashable {
    let text: TelegramFormattedText
    /// Position in the original message, measured in UTF-16 code units.
    let position: Int

    static func from(_ object: [String: Any]?) -> TelegramTextQuote? {
        guard let object,
              object.string(forKey: "@type") == "textQuote",
              let text = TelegramFormattedText.from(object.dictionary(forKey: "text")),
              let position = object.int(forKey: "position") else { return nil }
        return TelegramTextQuote(text: text, position: position)
    }

    var tdlibObject: [String: Any] {
        ["@type": "inputTextQuote", "text": text.tdlibObject, "position": position]
    }
}

struct TelegramReplyTarget: Equatable, Hashable {
    let messageID: Int64
    let preview: String
    let quote: TelegramTextQuote?

    static func forMessage(_ message: TelegramMessage, quote: TelegramTextQuote? = nil) -> TelegramReplyTarget {
        TelegramReplyTarget(messageID: message.id, preview: message.text, quote: quote)
    }

    var tdlibObject: [String: Any] {
        var object: [String: Any] = [
            "@type": "inputMessageReplyToMessage",
            "message_id": messageID
        ]
        if let quote { object["quote"] = quote.tdlibObject }
        return object
    }
}

enum TelegramSendingState: Equatable, Hashable {
    case sent
    case sending
    case failed(String)
}

/// A TDLib reaction type. Unknown future variants are displayable but are
/// never sent back to TDLib by this client.
enum TelegramReactionType: Equatable, Hashable, Identifiable {
    case emoji(String)
    case customEmoji(Int64)
    case paid
    case unsupported(String)

    /// Offered only until Telegram says what a particular chat actually allows.
    /// These are Telegram's own free reactions, spelled the way the server
    /// spells them — the heart is a bare `❤`, not `❤️`.
    static let quickReactions: [TelegramReactionType] = ["👍", "👎", "❤", "🔥", "🎉", "😁", "😢"].map(TelegramReactionType.emoji)

    /// Telegram spells the same reaction with and without the emoji
    /// presentation selector (U+FE0F) depending on where it came from: `❤` on
    /// the wire, `❤️` in most source files. Treating those as two different
    /// reactions is what let a perfectly valid tap miss the server's own list
    /// of what a chat allows, so identity ignores the selector.
    static func normalizedEmoji(_ emoji: String) -> String {
        String(String.UnicodeScalarView(emoji.unicodeScalars.filter { $0.value != 0xFE0F }))
    }

    var id: String {
        switch self {
        case .emoji(let emoji): "emoji:\(Self.normalizedEmoji(emoji))"
        case .customEmoji(let id): "custom:\(id)"
        case .paid: "paid"
        case .unsupported(let type): "unsupported:\(type)"
        }
    }

    static func == (lhs: TelegramReactionType, rhs: TelegramReactionType) -> Bool { lhs.id == rhs.id }

    func hash(into hasher: inout Hasher) { hasher.combine(id) }

    /// The server's own spelling of this reaction, when Telegram offered one.
    /// `addMessageReaction` matches the emoji string exactly, so the request
    /// carries what Telegram sent rather than what this app happens to type.
    func spelledAsServerOffered(in available: Set<TelegramReactionType>) -> TelegramReactionType {
        guard let index = available.firstIndex(of: self) else { return self }
        return available[index]
    }

    var displayEmoji: String {
        switch self {
        case .emoji(let emoji): Self.drawnAsEmoji(emoji)
        case .customEmoji: "✨"
        case .paid: "⭐️"
        case .unsupported: "✨"
        }
    }

    /// Telegram's own spelling of some reactions carries no presentation
    /// selector — its heart is a bare U+2764, which macOS draws as the black
    /// text-style ❤︎ rather than the red ❤️ everyone expects. The selector goes
    /// back on for drawing only; `tdlibObject` keeps sending the exact string
    /// Telegram matches on.
    static func drawnAsEmoji(_ emoji: String) -> String {
        guard emoji.unicodeScalars.count == 1,
              let scalar = emoji.unicodeScalars.first,
              scalar.properties.isEmoji,
              scalar.properties.isEmojiPresentation == false else { return emoji }
        return emoji + "\u{FE0F}"
    }

    var isSelectable: Bool {
        switch self {
        case .emoji, .customEmoji: true
        case .paid, .unsupported: false
        }
    }

    var tdlibObject: [String: Any]? {
        switch self {
        case .emoji(let emoji): ["@type": "reactionTypeEmoji", "emoji": emoji]
        case .customEmoji(let id): ["@type": "reactionTypeCustomEmoji", "custom_emoji_id": id]
        case .paid, .unsupported: nil
        }
    }

    static func from(_ object: [String: Any]?) -> TelegramReactionType? {
        guard let object, let type = object.string(forKey: "@type") else { return nil }
        switch type {
        case "reactionTypeEmoji":
            guard let emoji = object.string(forKey: "emoji"), emoji.isEmpty == false else { return nil }
            return .emoji(emoji)
        case "reactionTypeCustomEmoji":
            guard let id = object.int64(forKey: "custom_emoji_id") else { return nil }
            return .customEmoji(id)
        case "reactionTypePaid": return .paid
        default: return .unsupported(type)
        }
    }
}

struct TelegramMessageReaction: Equatable, Hashable, Identifiable {
    let type: TelegramReactionType
    let count: Int
    let isChosen: Bool

    var id: String { type.id }

    static func from(_ object: [String: Any]) -> TelegramMessageReaction? {
        guard let type = TelegramReactionType.from(object.dictionary(forKey: "type")),
              let count = object.int(forKey: "total_count"), count > 0 else { return nil }
        return TelegramMessageReaction(type: type, count: count, isChosen: object.bool(forKey: "is_chosen") ?? false)
    }

    static func parse(_ values: [Any]?) -> [TelegramMessageReaction] {
        (values ?? [])
            .compactMap { $0 as? [String: Any] }
            .compactMap(TelegramMessageReaction.from)
    }
}

struct TelegramMessageReactionKey: Hashable {
    let chatID: Int64
    let messageID: Int64
}

/// Why a reaction was not sent.
///
/// A refusal used to be a bare `false`, which meant a tap that went nowhere
/// looked exactly like a tap that was never made. Naming the reason is what
/// makes a blocked reaction visible in the log instead of silent.
enum TelegramReactionRefusal: String {
    /// A local placeholder for a message Telegram has not accepted yet.
    case notSentYet
    /// Paid and future reaction variants this client never sends.
    case notSelectable
    /// Telegram said this chat does not allow reacting at all.
    case chatForbidsReactions
    /// The chat allows only a fixed list, and this reaction is not on it.
    case notInChatList
    /// Already at the chat's `max_reaction_count`.
    case tooManyChosen
    /// The request could not be built at all.
    case malformedRequest
}

enum TelegramAvailableMessageReactions {
    private static let lists = ["top_reactions", "recent_reactions", "popular_reactions"]

    static func types(from object: [String: Any]) -> Set<TelegramReactionType> {
        Set(orderedTypes(from: object))
    }

    /// In the order Telegram offered them, duplicates dropped. That order is
    /// the one the user already knows from Telegram, so it is the picker's too.
    static func orderedTypes(from object: [String: Any]) -> [TelegramReactionType] {
        var seen: Set<TelegramReactionType> = []
        return lists
            .flatMap { object.array(forKey: $0) ?? [] }
            .compactMap { $0 as? [String: Any] }
            .compactMap { TelegramReactionType.from($0.dictionary(forKey: "type")) }
            .filter { $0.isSelectable && seen.insert($0).inserted }
    }

    /// Set when Telegram is saying nobody may react here at all, which is a
    /// different answer from an empty list and worth reporting as such.
    static func unavailabilityReason(from object: [String: Any]) -> String? {
        object.dictionary(forKey: "unavailability_reason")?.string(forKey: "@type")
    }
}

/// Chat-level reaction policy from `chat.available_reactions`.
enum TelegramChatReactionAvailability: Equatable {
    case all(maxReactionCount: Int)
    case some([TelegramReactionType], maxReactionCount: Int)

    var maxReactionCount: Int {
        switch self {
        case .all(let count), .some(_, let count): count
        }
    }

    func allows(_ reaction: TelegramReactionType) -> Bool {
        guard reaction.isSelectable else { return false }
        return switch self {
        case .all(let maximum): maximum > 0
        case .some(let types, let maximum): maximum > 0 && types.contains(reaction)
        }
    }

    static func from(_ object: [String: Any]?) -> TelegramChatReactionAvailability? {
        guard let object else { return nil }
        let maximum = max(0, object.int(forKey: "max_reaction_count") ?? 0)
        return switch object.string(forKey: "@type") {
        case "chatAvailableReactionsAll": .all(maxReactionCount: maximum)
        case "chatAvailableReactionsSome":
            .some(
                (object.array(forKey: "reactions") ?? [])
                    .compactMap { $0 as? [String: Any] }
                    .compactMap(TelegramReactionType.from),
                maxReactionCount: maximum
            )
        default: nil
        }
    }
}

/// Request JSON uses only the TDLib 1.8.67 function and reaction variant names.
enum TelegramReactionRequest {
    static func add(chatID: Int64, messageID: Int64, reaction: TelegramReactionType) -> [String: Any]? {
        make(type: "addMessageReaction", chatID: chatID, messageID: messageID, reaction: reaction, isBig: false, updateRecent: true)
    }

    static func remove(chatID: Int64, messageID: Int64, reaction: TelegramReactionType) -> [String: Any]? {
        make(type: "removeMessageReaction", chatID: chatID, messageID: messageID, reaction: reaction)
    }

    /// The request one tap becomes.
    ///
    /// Pure, so which of the two functions goes out — and with which
    /// identifiers and which spelling of the emoji — is checkable without
    /// TDLib. `isChosen` is Telegram's own `is_chosen` for this reaction, never
    /// something inferred from a count.
    static func toggle(
        chatID: Int64,
        messageID: Int64,
        reaction: TelegramReactionType,
        isChosen: Bool,
        offered: Set<TelegramReactionType> = []
    ) -> [String: Any]? {
        let outgoing = reaction.spelledAsServerOffered(in: offered)
        return isChosen
            ? remove(chatID: chatID, messageID: messageID, reaction: outgoing)
            : add(chatID: chatID, messageID: messageID, reaction: outgoing)
    }

    static func availableForMessage(chatID: Int64, messageID: Int64) -> [String: Any]? {
        guard messageID > 0 else { return nil }
        return [
            "@type": "getMessageAvailableReactions",
            "chat_id": chatID,
            "message_id": messageID,
            "row_size": 7
        ]
    }

    private static func make(
        type: String,
        chatID: Int64,
        messageID: Int64,
        reaction: TelegramReactionType,
        isBig: Bool? = nil,
        updateRecent: Bool? = nil
    ) -> [String: Any]? {
        guard messageID > 0, let reactionObject = reaction.tdlibObject else { return nil }
        var request: [String: Any] = [
            "@type": type,
            "chat_id": chatID,
            "message_id": messageID,
            "reaction_type": reactionObject
        ]
        if let isBig { request["is_big"] = isBig }
        if let updateRecent { request["update_recent_reactions"] = updateRecent }
        return request
    }
}

struct TelegramMessage: Identifiable, Equatable, Hashable {
    let id: Int64
    let chatID: Int64
    let senderUserID: Int64?
    let senderChatID: Int64?
    let authorSignature: String?
    var text: String
    let date: Date
    let isOutgoing: Bool
    var sendingState: TelegramSendingState
    let replyToMessageID: Int64?
    /// TDLib includes this for cross-chat replies. It is normally the current
    /// chat, but it must not be inferred when the server supplied another id.
    let replyToChatID: Int64?
    var entities: [TelegramTextEntity]
    let replyQuote: TelegramTextQuote?
    var media: TelegramMessageMedia? = nil
    var mediaAlbumID: Int64? = nil
    /// Live TDLib state only; reactions are not copied into CRM persistence.
    var reactions: [TelegramMessageReaction] = []
    /// Set only while Telegram is holding this message to send later. Such a
    /// message must never appear in the ordinary history — the client has not
    /// received it yet.
    var scheduledSendDate: Date? = nil
    /// Where this message was forwarded from, when it was forwarded at all.
    /// The origin is not the sender: the sender is whoever forwarded it here.
    var forwardInfo: TelegramForwardInfo? = nil
    /// A membership event, kept as identifiers until names can be put to them.
    var serviceEvent: TelegramServiceEvent? = nil
    /// When Telegram last accepted an edit of this message, if ever.
    var editDate: Date? = nil
    /// What TDLib reports may be done with this message. `nil` means the
    /// answer has not been asked for yet — never "no".
    var capabilities: TelegramMessageCapabilities? = nil
    /// Bot buttons: an inline keyboard under the message, or a reply keyboard.
    var replyMarkup: TelegramReplyMarkup? = nil

    init(
        id: Int64,
        chatID: Int64,
        senderUserID: Int64? = nil,
        senderChatID: Int64? = nil,
        authorSignature: String? = nil,
        text: String,
        date: Date,
        isOutgoing: Bool,
        sendingState: TelegramSendingState,
        replyToMessageID: Int64?,
        replyToChatID: Int64? = nil,
        entities: [TelegramTextEntity] = [],
        replyQuote: TelegramTextQuote? = nil,
        media: TelegramMessageMedia? = nil,
        mediaAlbumID: Int64? = nil,
        scheduledSendDate: Date? = nil,
        reactions: [TelegramMessageReaction] = [],
        forwardInfo: TelegramForwardInfo? = nil,
        serviceEvent: TelegramServiceEvent? = nil,
        editDate: Date? = nil,
        capabilities: TelegramMessageCapabilities? = nil,
        replyMarkup: TelegramReplyMarkup? = nil
    ) {
        self.id = id
        self.chatID = chatID
        self.senderUserID = senderUserID
        self.senderChatID = senderChatID
        self.authorSignature = authorSignature
        self.text = text
        self.date = date
        self.isOutgoing = isOutgoing
        self.sendingState = sendingState
        self.replyToMessageID = replyToMessageID
        self.replyToChatID = replyToChatID
        self.entities = entities
        self.replyQuote = replyQuote
        self.media = media
        self.mediaAlbumID = mediaAlbumID
        self.scheduledSendDate = scheduledSendDate
        self.forwardInfo = forwardInfo
        self.serviceEvent = serviceEvent
        self.reactions = reactions
        self.editDate = editDate
        self.capabilities = capabilities
        self.replyMarkup = replyMarkup
    }

    var isScheduled: Bool { scheduledSendDate != nil }

    var senderIdentity: TelegramMessageSenderIdentity? {
        if let senderUserID { return .user(senderUserID) }
        if let senderChatID { return .chat(senderChatID) }
        return nil
    }

    var isFailed: Bool {
        if case .failed = sendingState { return true }
        return false
    }

    static func fromMessageObject(_ object: [String: Any]) -> TelegramMessage? {
        guard let id = object.int64(forKey: "id"),
              let chatID = object.int64(forKey: "chat_id") else { return nil }

        let sendingState: TelegramSendingState
        if let state = object.dictionary(forKey: "sending_state") {
            switch state.string(forKey: "@type") {
            case "messageSendingStatePending": sendingState = .sending
            case "messageSendingStateFailed":
                sendingState = .failed(state.dictionary(forKey: "error")?.string(forKey: "message") ?? "Не удалось отправить")
            default: sendingState = .sending
            }
        } else {
            sendingState = .sent
        }

        // `messageSchedulingStateSendAtDate.send_date` — the only scheduling
        // state that carries a moment in time; the others mean "when online"
        // and "when processed", which have no date to show.
        let scheduling = object.dictionary(forKey: "scheduling_state")
        let scheduledSendDate: Date? = scheduling
            .flatMap { $0.string(forKey: "@type") == "messageSchedulingStateSendAtDate" ? $0 : nil }
            .flatMap { $0.int(forKey: "send_date") }
            .map { Date(timeIntervalSince1970: TimeInterval($0)) }

        let content = object.dictionary(forKey: "content")
        let interactionInfo = object.dictionary(forKey: "interaction_info")
        let formattedText = TelegramFormattedText.fromMessageContent(content)
        let reply = object.dictionary(forKey: "reply_to")
        let sender = object.dictionary(forKey: "sender_id")
        let senderType = sender?.string(forKey: "@type")
        let rawSignature = object.string(forKey: "author_signature")?.trimmingCharacters(in: .whitespacesAndNewlines)
        return TelegramMessage(
            id: id,
            chatID: chatID,
            senderUserID: senderType == "messageSenderUser" ? sender?.int64(forKey: "user_id") : nil,
            senderChatID: senderType == "messageSenderChat" ? sender?.int64(forKey: "chat_id") : nil,
            authorSignature: rawSignature?.isEmpty == false ? rawSignature : nil,
            text: formattedText?.text
                ?? content?.messageText(isOutgoing: object.bool(forKey: "is_outgoing") ?? false)
                ?? "Сообщение",
            date: Date(timeIntervalSince1970: TimeInterval(object.int(forKey: "date") ?? 0)),
            isOutgoing: object.bool(forKey: "is_outgoing") ?? false,
            sendingState: sendingState,
            replyToMessageID: reply?.int64(forKey: "message_id")
                ?? object.int64(forKey: "reply_to_message_id"),
            replyToChatID: reply?.int64(forKey: "chat_id"),
            entities: formattedText?.entities ?? [],
            replyQuote: TelegramTextQuote.from(reply?.dictionary(forKey: "quote")),
            media: content.flatMap(TelegramMessageMedia.fromContent),
            mediaAlbumID: object.int64(forKey: "media_album_id")
                .flatMap { $0 == 0 ? nil : $0 },
            scheduledSendDate: scheduledSendDate,
            reactions: TelegramMessageReaction.parse(interactionInfo?.dictionary(forKey: "reactions")?.array(forKey: "reactions")),
            forwardInfo: TelegramForwardInfo.from(object.dictionary(forKey: "forward_info")),
            serviceEvent: TelegramServiceEvent.from(
                content,
                senderUserID: senderType == "messageSenderUser" ? sender?.int64(forKey: "user_id") : nil
            ),
            editDate: (object.int(forKey: "edit_date")).flatMap { $0 > 0 ? Date(timeIntervalSince1970: TimeInterval($0)) : nil },
            capabilities: TelegramMessageCapabilities.from(object),
            replyMarkup: TelegramReplyMarkup.from(object.dictionary(forKey: "reply_markup"))
        )
    }

    /// A TDLib reply that carries a message, whichever shape it arrives in.
    ///
    /// `sendMessage` answers with the message object itself; the updates —
    /// `updateMessageSendSucceeded` and friends — wrap it in a `message`
    /// member. Reading only the member, which a `sendMessage` reply never has,
    /// is what left the composer spinning after a message had really gone out.
    static func fromSendResponse(_ response: [String: Any]) -> TelegramMessage? {
        fromMessageObject(response.dictionary(forKey: "message") ?? response)
    }

    func withContent(_ content: [String: Any]) -> TelegramMessage {
        var copy = self
        copy.text = content.messageText(isOutgoing: isOutgoing)
        if let formatted = TelegramFormattedText.fromMessageContent(content) {
            copy.text = formatted.text
            copy.entities = formatted.entities
        } else {
            copy.entities = []
        }
        copy.media = TelegramMessageMedia.fromContent(content)
        return copy
    }

    /// The same message with a freshly answered capability set. Used when the
    /// menu asks TDLib what this message allows, so the window keeps one copy.
    func withCapabilities(_ capabilities: TelegramMessageCapabilities?) -> TelegramMessage {
        var copy = self
        copy.capabilities = capabilities
        return copy
    }
}

enum TelegramMessageSenderIdentity: Equatable, Hashable {
    case user(Int64)
    case chat(Int64)

    static func from(_ object: [String: Any]) -> TelegramMessageSenderIdentity? {
        switch object.string(forKey: "@type") {
        case "messageSenderUser": return object.int64(forKey: "user_id").map(Self.user)
        case "messageSenderChat": return object.int64(forKey: "chat_id").map(Self.chat)
        default: return nil
        }
    }
}

// MARK: - Статус исходящего сообщения

/// What Telegram can honestly say about a message this client sent.
///
/// TDLib 1.8.67 has no notion of delivery at all — `MessageSendingState` has
/// exactly two variants, `Pending` and `Failed`, and the word "deliver" does
/// not appear anywhere in `td_api.h`. A message that is neither pending nor
/// failed has been accepted by the server; whether it reached anyone's device
/// is not something Telegram tells a client. So there is deliberately no
/// `delivered` case here: showing one would be inventing a fact.
enum TelegramOutgoingStatus: Equatable, Hashable {
    /// Still on its way to the server.
    case sending
    /// The server rejected it.
    case failed
    /// The server took it. One tick.
    case sent
    /// The other side's read cursor has passed it. Two ticks.
    case read
}

enum TelegramMessageStatusResolver {
    /// `nil` for anything the user did not send: incoming messages never carry
    /// ticks.
    ///
    /// Read state is a chat-level cursor compared against the message
    /// identifier — TDLib orders message ids within a chat, and
    /// `last_read_outbox_message_id` is expressed in those same ids.
    nonisolated static func status(
        isOutgoing: Bool,
        sendingState: TelegramSendingState,
        messageID: Int64,
        lastReadOutboxMessageID: Int64?,
        hasReadReceipts: Bool
    ) -> TelegramOutgoingStatus? {
        guard isOutgoing else { return nil }

        switch sendingState {
        case .sending: return .sending
        case .failed: return .failed
        case .sent: break
        }

        // A local placeholder has no server identifier to compare yet.
        guard messageID > 0 else { return .sending }
        // A channel post has no reader to report back: Telegram counts views
        // there instead, so a tick pair would be a claim nobody made.
        guard hasReadReceipts, let cursor = lastReadOutboxMessageID else { return .sent }
        return messageID <= cursor ? .read : .sent
    }
}

// MARK: - Пересланные сообщения

/// Where a forwarded message came from.
///
/// These are exactly TDLib's four `MessageOrigin` variants. The origin is not
/// the message's `sender_id` — the sender is whoever forwarded it into this
/// chat, which is a different person entirely.
enum TelegramForwardOrigin: Equatable, Hashable {
    case user(userID: Int64)
    /// Telegram itself supplies the name when the original author's account is
    /// hidden by their privacy settings; there is no id to resolve.
    case hiddenUser(name: String)
    case chat(chatID: Int64, authorSignature: String?)
    case channel(chatID: Int64, messageID: Int64, authorSignature: String?)
    /// A variant this client does not know. Never resolved to the sender.
    case unsupported

    static func from(_ object: [String: Any]?) -> TelegramForwardOrigin? {
        guard let object, let type = object.string(forKey: "@type") else { return nil }
        func signature(_ key: String) -> String? {
            let value = object.string(forKey: key)?.trimmingCharacters(in: .whitespacesAndNewlines)
            return value?.isEmpty == false ? value : nil
        }
        switch type {
        case "messageOriginUser":
            guard let userID = object.int64(forKey: "sender_user_id") else { return .unsupported }
            return .user(userID: userID)
        case "messageOriginHiddenUser":
            let name = object.string(forKey: "sender_name")?.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let name, name.isEmpty == false else { return .unsupported }
            return .hiddenUser(name: name)
        case "messageOriginChat":
            guard let chatID = object.int64(forKey: "sender_chat_id") else { return .unsupported }
            return .chat(chatID: chatID, authorSignature: signature("author_signature"))
        case "messageOriginChannel":
            guard let chatID = object.int64(forKey: "chat_id") else { return .unsupported }
            return .channel(
                chatID: chatID,
                messageID: object.int64(forKey: "message_id") ?? 0,
                authorSignature: signature("author_signature")
            )
        default:
            return .unsupported
        }
    }

    /// The user this origin needs looked up, if any.
    var userIDToResolve: Int64? {
        if case .user(let userID) = self { return userID }
        return nil
    }

    /// The chat this origin needs a title for, if any.
    var chatIDToResolve: Int64? {
        switch self {
        case .chat(let chatID, _), .channel(let chatID, _, _): return chatID
        case .user, .hiddenUser, .unsupported: return nil
        }
    }
}

struct TelegramForwardInfo: Equatable, Hashable {
    let origin: TelegramForwardOrigin
    let date: Date?

    static func from(_ object: [String: Any]?) -> TelegramForwardInfo? {
        guard let object,
              let origin = TelegramForwardOrigin.from(object.dictionary(forKey: "origin")) else { return nil }
        let date = object.int(forKey: "date").map { Date(timeIntervalSince1970: TimeInterval($0)) }
        return TelegramForwardInfo(origin: origin, date: date)
    }
}

// MARK: - Служебные события

/// A membership event, kept as data until something can put names to the
/// identifiers.
///
/// Turning these into a sentence at parse time is what produced "Новый
/// участник": the name is not known yet when the message is parsed, and the
/// string could never be revisited once the user arrived.
enum TelegramServiceEvent: Equatable, Hashable {
    /// `actorUserID` is whoever performed the addition — `nil` when the message
    /// carries no sender. Members are the people added.
    case membersAdded(actorUserID: Int64?, memberUserIDs: [Int64])
    /// `messageChatJoinByLink` carries no user of its own: the joiner is the
    /// message's own sender.
    case joinedByLink(userID: Int64?)
    case joinedByRequest(userID: Int64?)
    case memberRemoved(actorUserID: Int64?, userID: Int64)
    case titleChanged(String)

    /// `senderUserID` is the message's sender, which TDLib defines as the actor
    /// for each of these contents.
    static func from(_ content: [String: Any]?, senderUserID: Int64?) -> TelegramServiceEvent? {
        guard let content, let type = content.string(forKey: "@type") else { return nil }
        switch type {
        case "messageChatAddMembers":
            let members = (content.array(forKey: "member_user_ids") ?? [])
                .compactMap { ($0 as? NSNumber)?.int64Value }
            guard members.isEmpty == false else { return nil }
            return .membersAdded(actorUserID: senderUserID, memberUserIDs: members)
        case "messageChatJoinByLink":
            return .joinedByLink(userID: senderUserID)
        case "messageChatJoinByRequest":
            return .joinedByRequest(userID: senderUserID)
        case "messageChatDeleteMember":
            guard let userID = content.int64(forKey: "user_id") else { return nil }
            return .memberRemoved(actorUserID: senderUserID, userID: userID)
        case "messageChatChangeTitle":
            let title = content.string(forKey: "title")?.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let title, title.isEmpty == false else { return nil }
            return .titleChanged(title)
        default:
            return nil
        }
    }

    /// Every user this event needs looked up.
    var userIDsToResolve: [Int64] {
        switch self {
        case .membersAdded(let actor, let members): return ([actor] + members.map(Optional.some)).compactMap { $0 }
        case .joinedByLink(let userID), .joinedByRequest(let userID): return [userID].compactMap { $0 }
        case .memberRemoved(let actor, let userID): return [actor, userID].compactMap { $0 }
        case .titleChanged: return []
        }
    }
}

enum TelegramServiceEventResolver {
    /// The sentence a service event reads as, given whatever names are known.
    ///
    /// `name` returns `nil` while a user is still being fetched, and the
    /// wording falls back to something true rather than inventing an actor.
    static func sentence(
        for event: TelegramServiceEvent,
        name: (Int64) -> String?
    ) -> String {
        func named(_ userID: Int64?) -> String? { userID.flatMap(name) }
        func list(_ userIDs: [Int64]) -> String? {
            let names = userIDs.compactMap(name)
            guard names.count == userIDs.count, names.isEmpty == false else { return nil }
            return names.joined(separator: ", ")
        }

        switch event {
        case .membersAdded(let actorUserID, let memberUserIDs):
            // Telegram sends a self-add when somebody joins on their own.
            if memberUserIDs.count == 1, let actorUserID, actorUserID == memberUserIDs[0] {
                guard let who = named(actorUserID) else { return "Участник присоединился к группе" }
                return "\(who) присоединился к группе"
            }
            guard let added = list(memberUserIDs) else {
                return memberUserIDs.count == 1 ? "Участник добавлен в группу" : "Добавлены новые участники"
            }
            // Without a name for the actor, say what is known instead of
            // guessing who did it.
            guard let actor = named(actorUserID) else {
                return memberUserIDs.count == 1 ? "\(added) добавлен в группу" : "Добавлены: \(added)"
            }
            return "\(actor) добавил: \(added)"
        case .joinedByLink(let userID):
            guard let who = named(userID) else { return "Участник присоединился по ссылке" }
            return "\(who) присоединился по ссылке"
        case .joinedByRequest(let userID):
            guard let who = named(userID) else { return "Участник присоединился по заявке" }
            return "\(who) присоединился по заявке"
        case .memberRemoved(let actorUserID, let userID):
            if let actorUserID, actorUserID == userID {
                guard let who = named(userID) else { return "Участник вышел из группы" }
                return "\(who) вышел из группы"
            }
            guard let removed = named(userID) else { return "Участник удалён из группы" }
            guard let actor = named(actorUserID) else { return "\(removed) удалён из группы" }
            return "\(actor) удалил: \(removed)"
        case .titleChanged(let title):
            return "Название изменено на «\(title)»"
        }
    }
}

/// Whether two neighbouring messages read as one run from the same person.
///
/// Pure, so the rule that decides where a group begins can be checked without
/// a conversation on screen.
enum TelegramMessageGrouping {
    /// How long a pause still counts as the same run.
    static let maximumGap: TimeInterval = 5 * 60

    static func isRun(
        _ earlier: TelegramMessage,
        _ later: TelegramMessage,
        calendar: Calendar = .current
    ) -> Bool {
        guard earlier.isOutgoing == later.isOutgoing,
              calendar.isDate(earlier.date, inSameDayAs: later.date),
              later.date.timeIntervalSince(earlier.date) <= maximumGap else { return false }

        if earlier.senderIdentity == later.senderIdentity { return true }

        // A message this client has only just sent has no sender yet — Telegram
        // assigns one when it answers. Comparing identities put that message in
        // a group of its own for as long as the round trip took, and it then
        // visibly moved up by the group's top padding once the answer arrived
        // and the grouping settled. Everything this account sends is from the
        // same author either way.
        return earlier.isOutgoing && later.isOutgoing
            && (earlier.senderIdentity == nil || later.senderIdentity == nil)
    }
}

enum TelegramSenderLabelResolver {
    static let unknownSender = "Неизвестный отправитель"

    static func displayName(
        for message: TelegramMessage,
        user: TelegramUserInfo?,
        senderChatTitle: String?
    ) -> String {
        guard message.isOutgoing == false else { return "Вы" }

        if let userID = message.senderUserID {
            guard let user, user.id == userID else { return unknownSender }
            let name = user.displayName
            return user.isBot ? "\(name) · бот" : name
        }

        if message.senderChatID != nil {
            let title = senderChatTitle?.trimmingCharacters(in: .whitespacesAndNewlines)
            let signature = message.authorSignature?.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let title, title.isEmpty == false, title != "Чат Telegram" else {
                return signature.flatMap { $0.isEmpty ? nil : $0 } ?? unknownSender
            }
            guard let signature, signature.isEmpty == false,
                  signature.localizedCaseInsensitiveCompare(title) != .orderedSame else {
                return title
            }
            return "\(title) · \(signature)"
        }

        return unknownSender
    }

    static func shouldShowLabel(
        for message: TelegramMessage,
        after previousMessage: TelegramMessage?,
        inMultiAuthorChat: Bool
    ) -> Bool {
        guard inMultiAuthorChat, message.isOutgoing == false else { return false }
        guard let identity = message.senderIdentity else { return true }
        return previousMessage?.isOutgoing == true || previousMessage?.senderIdentity != identity
    }
}
