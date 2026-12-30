import Foundation

actor TelegramEngine {
    private let repository: CRMRepository
    private let eventHub: EventHub
    private var client: TDLibClient?
    private var updateContinuation: AsyncStream<[String: Any]>.Continuation?
    private var updateTask: Task<Void, Never>?
    var authorization = AuthorizationDTO(
        state: "needsCredentials", prompt: "Введите Telegram API ID и API hash.", hint: nil,
        error: nil, credentialsConfigured: false, accountName: nil
    )
    private var chats: [Int64: TelegramChat] = [:]
    private var histories: [Int64: ChatHistory] = [:]
    private var initialHistoryTasks: [Int64: Task<Void, Error>] = [:]
    private var historyDiagnosticsByChat: [Int64: HistoryDiagnostics] = [:]
    private var openChatID: Int64?
    private var lastReadOutboxID: [Int64: Int64] = [:]
    private var botUserIDs: Set<Int64> = []
    /// Display names for message senders and service events. Filled from
    /// `updateUser` and, when a history page names somebody unseen, by one
    /// `getUser` per person rather than one per message.
    private var userNames: [Int64: String] = [:]
    /// Public @usernames (nil value = looked up, has none), per user and per supergroup.
    private var userUsernames: [Int64: String?] = [:]
    private var supergroupUsernames: [Int64: String?] = [:]
    /// Telegram's own view of a chat for the header: presence, members, bio.
    private var chatDetails: [Int64: ChatDetailsDTO] = [:]
    /// TDLib sends the complete active standard-reaction catalogue through
    /// `updateActiveEmojiReactions` after authorization and whenever it changes.
    private var activeEmojiReactions: [TelegramReactionType] = []
    /// Last known presence per user, so a private chat's header can be built
    /// without asking TDLib again on every render.
    private var userPresence: [Int64: (state: String, lastSeen: Date?)] = [:]
    /// Files a user started downloading from the browser. Their `updateFile`
    /// progress is forwarded; every other file's is not.
    private var watchedDownloads: Set<Int64> = []
    /// The signed-in account, for telling a mention of *you* from any other.
    private var myIdentity: TelegramIdentity?
    /// One search pass over many chats is not free; Focus reuses it briefly.
    private var mentionFeedCache: (at: Date, items: [MentionFeedItemDTO])?
    /// The one rebuild in flight; every caller waits on it rather than
    /// starting a second pass over the same chats.
    private var mentionFeedTask: Task<[MentionFeedItemDTO], Error>?
    private let encoder = JSONEncoder()
    /// Telegram Business quick replies, kept up to date from TDLib's updates.
    var quickReplyCache: [Int: QuickReplyDTO] = [:]
    var quickReplyOrder: [Int] = []
    /// Basic group chat id → the supergroup chat that replaced it.
    var upgradedChats: [Int64: Int64] = [:]

    init(repository: CRMRepository, eventHub: EventHub) {
        self.repository = repository
        self.eventHub = eventHub
        encoder.dateEncodingStrategy = .iso8601
    }

    func start() async {
        do {
            let apiID = try KeychainStore.read("telegram.api-id")
            let apiHash = try KeychainStore.read("telegram.api-hash")
            guard let apiID, let apiHash, Int(apiID) != nil, !apiHash.isEmpty else { return }
            authorization.credentialsConfigured = true
            try await startClient()
        } catch {
            authorization.error = safeError(error)
        }
    }

    func status() -> AuthorizationDTO { authorization }

    func configure(apiID: String, apiHash: String) async throws -> AuthorizationDTO {
        let cleanID = apiID.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanHash = apiHash.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let numericID = Int(cleanID), numericID > 0, !cleanHash.isEmpty else {
            throw EngineError.invalidCredentials
        }
        try KeychainStore.save(cleanID, account: "telegram.api-id")
        try KeychainStore.save(cleanHash, account: "telegram.api-hash")
        authorization.credentialsConfigured = true
        authorization.error = nil
        try await startClient()
        return authorization
    }

    func submitAuthorization(_ input: AuthorizationInput) async throws -> AuthorizationDTO {
        let value = input.value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        switch authorization.state {
        case "waitingForPhoneNumber":
            guard !value.isEmpty else { throw EngineError.invalidAuthorizationInput }
            _ = try await requestThrowing(["@type": "setAuthenticationPhoneNumber", "phone_number": value])
        case "waitingForCode":
            guard !value.isEmpty else { throw EngineError.invalidAuthorizationInput }
            _ = try await requestThrowing(["@type": "checkAuthenticationCode", "code": value])
        case "waitingForPassword":
            guard !value.isEmpty else { throw EngineError.invalidAuthorizationInput }
            _ = try await requestThrowing(["@type": "checkAuthenticationPassword", "password": value])
        case "waitingForEmailAddress":
            guard !value.isEmpty else { throw EngineError.invalidAuthorizationInput }
            _ = try await requestThrowing(["@type": "setAuthenticationEmailAddress", "email_address": value])
        case "waitingForEmailCode":
            guard !value.isEmpty else { throw EngineError.invalidAuthorizationInput }
            _ = try await requestThrowing(["@type": "checkAuthenticationEmailCode", "code": ["@type": "emailAddressAuthenticationCode", "code": value]])
        case "waitingForRegistration":
            guard let firstName = input.firstName?.trimmingCharacters(in: .whitespacesAndNewlines), !firstName.isEmpty else {
                throw EngineError.invalidAuthorizationInput
            }
            _ = try await requestThrowing(["@type": "registerUser", "first_name": firstName, "last_name": input.lastName ?? ""])
        default:
            throw EngineError.authorizationNotWaiting
        }
        return authorization
    }

    /// The chats one sidebar destination holds, in the order a chat list is
    /// read: pinned first, then by last message. Membership is decided by the
    /// same rules as native `ChatListProjection` — this is a working CRM, not
    /// the whole Telegram account.
    func chats(search query: String? = nil, lane rawLane: String? = nil) async throws -> [ChatDTO] {
        let records = try await repository.allChats()
        let statuses = try await repository.statuses()
        let roles = Dictionary(statuses.map { ($0.id, $0.role) }, uniquingKeysWith: { first, _ in first })
        let selected = CRMProjection.search(query, in: CRMProjection.chats(in: CRMLane.parse(rawLane), from: records, statusRoles: roles))
        let openTaskChatIDs = Set(try await repository.allOpenTasks().compactMap(\.telegramChatID))

        return selected
            .map { record in (record, chats[record.telegramID]) }
            .sorted { left, right in
                let leftPinned = left.1?.isPinned ?? false
                let rightPinned = right.1?.isPinned ?? false
                if leftPinned != rightPinned { return leftPinned }
                let leftDate = left.1?.lastMessageAt ?? left.0.lastMessageAt ?? .distantPast
                let rightDate = right.1?.lastMessageAt ?? right.0.lastMessageAt ?? .distantPast
                if leftDate != rightDate { return leftDate > rightDate }
                return left.0.title.localizedStandardCompare(right.0.title) == .orderedAscending
            }
            .map { ChatDTO(telegram: $0.1, crm: $0.0, hasOpenTask: openTaskChatIDs.contains($0.0.telegramID)) }
    }

    func chatContext(chatID: Int64) async throws -> ChatContextDTO {
        // WhatsApp chats live in the CRM only: there is no Telegram chat to ask.
        if WhatsAppBridge.isWhatsAppChat(chatID) {
            guard let record = try await repository.chat(telegramID: chatID) else { throw EngineError.chatNotFound }
            let tasks = try await repository.tasks(telegramID: chatID)
            return ChatContextDTO(
                chat: ChatDTO(telegram: nil, crm: record, hasOpenTask: tasks.contains { $0.isCompleted == false }),
                catalog: try await catalog(),
                tasks: tasks.map { TaskDTO($0, chatTitle: record.title) },
                details: ChatDetailsDTO(
                    chatID: String(chatID), presence: nil, lastSeenAt: nil, memberCount: nil, onlineMemberCount: nil, bio: nil,
                    isVerified: false, canSendMessages: true, canReactToMessages: false, availableReactions: []
                )
            )
        }
        let telegram = try await getChat(chatID)
        let record = try await repository.syncTelegramChat(telegram)
        let tasks = try await repository.tasks(telegramID: chatID)
        return ChatContextDTO(
            chat: ChatDTO(telegram: telegram, crm: record, hasOpenTask: tasks.contains { $0.isCompleted == false }),
            catalog: try await catalog(),
            tasks: tasks.map { TaskDTO($0, chatTitle: record.title) },
            details: await details(chatID: chatID)
        )
    }

    func openChatCore(_ chatID: Int64) async throws -> MessagePageDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        if openChatID != chatID, let previous = openChatID {
            _ = await request(["@type": "closeChat", "chat_id": previous])
        }
        _ = await request(["@type": "openChat", "chat_id": chatID])
        openChatID = chatID
        if histories[chatID]?.didLoadInitialPage != true {
            try await loadHistory(chatID: chatID, cursor: 0, direction: .older, initial: true)
        }
        await markReadIfNeeded(chatID)
        return await page(chatID)
    }

    func closeChat(_ chatID: Int64) async {
        guard openChatID == chatID else { return }
        _ = await request(["@type": "closeChat", "chat_id": chatID])
        openChatID = nil
    }

    func historyCore(chatID: Int64, cursor: Int64?, direction: String) async throws -> MessagePageDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        if histories[chatID]?.didLoadInitialPage != true {
            return try await openChatCore(chatID)
        }
        guard let cursor else { return await page(chatID) }
        let pageDirection: HistoryDirection = direction == "newer" ? .newer : .older
        try await loadHistory(chatID: chatID, cursor: cursor, direction: pageDirection, initial: false)
        return await page(chatID)
    }

    // MARK: - History from before a group became a supergroup

    /// Ids of messages from the basic group a supergroup replaced are shifted
    /// by this, so they never collide with the supergroup's own ids and still
    /// sort and page like any other message.
    static let legacyOffset: Int64 = 1 << 52

    func legacySource(of chatID: Int64) async -> Int64? {
        if let old = upgradedChats.first(where: { $0.value == chatID })?.key { return old }
        guard let raw = (try? await repository.chat(telegramID: chatID))?.migratedFrom else { return nil }
        return Int64(raw)
    }

    /// An action on a message from the old group is an action in the old group.
    func resolveLegacy(chatID: Int64, messageID: Int64) async -> (chatID: Int64, messageID: Int64) {
        guard messageID >= Self.legacyOffset, let old = await legacySource(of: chatID) else { return (chatID, messageID) }
        return (old, messageID - Self.legacyOffset)
    }

    private func remapLegacy(_ dto: MessageDTO, old: Int64, new: Int64) -> MessageDTO? {
        guard let data = try? encoder.encode(dto),
              var object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let id = (object["id"] as? String).flatMap(Int64.init), id > 0, id < Self.legacyOffset else { return nil }
        object["id"] = String(id + Self.legacyOffset)
        object["chatID"] = String(new)
        if let reply = (object["replyToMessageID"] as? String).flatMap(Int64.init), reply > 0, reply < Self.legacyOffset {
            let replyChat = object["replyToChatID"] as? String
            if replyChat == nil || replyChat == String(old) {
                object["replyToMessageID"] = String(reply + Self.legacyOffset)
                object["replyToChatID"] = String(new)
            }
        }
        guard let out = try? JSONSerialization.data(withJSONObject: object) else { return nil }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try? decoder.decode(MessageDTO.self, from: out)
    }

    /// The old group's messages, presented as part of the new chat. `before` is
    /// the old group's own id of the oldest message already shown.
    private func legacyWindow(old: Int64, new: Int64, before: Int64?) async throws -> MessagePageDTO {
        if histories[old]?.didLoadInitialPage != true {
            try await loadHistory(chatID: old, cursor: 0, direction: .older, initial: true)
        } else if let before {
            try await loadHistory(chatID: old, cursor: before, direction: .older, initial: false)
        }
        let source = await page(old)
        return MessagePageDTO(
            chatID: String(new), messages: source.messages.compactMap { remapLegacy($0, old: old, new: new) },
            hasOlder: source.hasOlder, hasNewer: false,
            oldestID: source.oldestID.flatMap(Int64.init).map { String($0 + Self.legacyOffset) }, newestID: nil
        )
    }

    private func withLegacyFlag(_ page: MessagePageDTO, chatID: Int64) async -> MessagePageDTO {
        guard !page.hasOlder, await legacySource(of: chatID) != nil else { return page }
        return MessagePageDTO(chatID: page.chatID, messages: page.messages, hasOlder: true, hasNewer: page.hasNewer,
                              oldestID: page.oldestID, newestID: page.newestID)
    }

    func openChat(_ chatID: Int64) async throws -> MessagePageDTO {
        await withLegacyFlag(try await openChatCore(chatID), chatID: chatID)
    }

    func history(chatID: Int64, cursor: Int64?, direction: String) async throws -> MessagePageDTO {
        guard direction != "newer", let old = await legacySource(of: chatID) else {
            return try await historyCore(chatID: chatID, cursor: cursor, direction: direction)
        }
        if let cursor, cursor >= Self.legacyOffset {
            return try await legacyWindow(old: old, new: chatID, before: cursor - Self.legacyOffset)
        }
        let own = try await historyCore(chatID: chatID, cursor: cursor, direction: direction)
        if own.hasOlder { return own }
        if cursor == nil { return await withLegacyFlag(own, chatID: chatID) }
        // The supergroup's own history is exhausted: continue into the old group.
        let legacy = try await legacyWindow(old: old, new: chatID, before: nil)
        return MessagePageDTO(chatID: own.chatID, messages: own.messages + legacy.messages, hasOlder: legacy.hasOlder,
                              hasNewer: own.hasNewer, oldestID: legacy.oldestID ?? own.oldestID, newestID: own.newestID)
    }

    func historyDiagnostics(chatID: Int64) -> HistoryDiagnosticsDTO {
        let diagnostics = historyDiagnosticsByChat[chatID] ?? HistoryDiagnostics(chatID: chatID)
        let history = histories[chatID] ?? ChatHistory()
        return diagnostics.dto(history: history)
    }

    func setDraft(
        chatID: Int64,
        text: String,
        replyTo: Int64?
    ) async throws {
        guard authorization.state == "ready" else {
            throw EngineError.telegramNotReady
        }

        let payload = Self.draftMessageObject(
            text: text,
            replyTo: replyTo,
            date: Int(Date().timeIntervalSince1970)
        )

        let response = try await requestThrowing([
            "@type": "setChatDraftMessage",
            "chat_id": chatID,

            // MorganCRM currently edits the root conversation,
            // not a forum/direct-message topic.
            "topic_id": NSNull(),

            "draft_message": payload ?? NSNull()
        ])

        guard response.string(forKey: "@type") == "ok" else {
            throw EngineError.invalidTelegramResponse
        }

        // Don't wait for updateChatDraftMessage to make our own UI current.
        await refreshChat(chatID, unreadCount: nil)
    }

    static func draftMessageObject(
        text: String,
        replyTo: Int64?,
        date: Int
    ) -> [String: Any]? {
        if text.isEmpty && replyTo == nil {
            return nil
        }

        let replyObject: Any

        if let replyTo {
            replyObject = [
                "@type": "inputMessageReplyToMessage",
                "message_id": replyTo,
                "quote": NSNull(),
                "checklist_task_id": 0,
                "poll_option_id": ""
            ]
        } else {
            replyObject = NSNull()
        }

        let content: Any

        if text.isEmpty {
            content = NSNull()
        } else {
            content = [
                "@type": "draftMessageContentText",
                "text": [
                    "@type": "formattedText",
                    "text": text,
                    "entities": []
                ],
                "link_preview_options": NSNull()
            ]
        }

        return [
            "@type": "draftMessage",
            "reply_to": replyObject,
            "date": date,
            "content": content,
            "effect_id": 0,
            "suggested_post_info": NSNull()
        ]
    }

    func sendText(chatID: Int64, text: String, replyTo: Int64?, scheduledFor: Date? = nil,
                  mentions: [MentionInput] = [], clearDraft: Bool = true,
                  quote: String? = nil, quotePosition: Int? = nil) async throws -> MessageDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty else { throw EngineError.emptyMessage }
        var requestBody: [String: Any] = [
            "@type": "sendMessage",
            "chat_id": chatID,
            "input_message_content": [
                "@type": "inputMessageText",
                "text": ["@type": "formattedText", "text": text, "entities": Self.mentionEntities(mentions, in: text)],
                "link_preview_options": NSNull(),
                "clear_draft": clearDraft
            ]
        ]
        if let replyTo {
            var reply: [String: Any] = ["@type": "inputMessageReplyToMessage", "message_id": replyTo]
            // A quote is the selected part of the message being answered,
            // exactly as Telegram's own clients send it.
            if let quote, quote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false {
                reply["quote"] = [
                    "@type": "inputTextQuote",
                    "text": ["@type": "formattedText", "text": quote, "entities": []],
                    "position": max(0, quotePosition ?? 0),
                ]
            }
            requestBody["reply_to"] = reply
        }
        if let scheduledFor {
            let sendDate = Int(scheduledFor.timeIntervalSince1970)
            guard sendDate > Int(Date().timeIntervalSince1970) else { throw EngineError.invalidScheduledDate }
            requestBody["options"] = [
                "@type": "messageSendOptions",
                "disable_notification": false,
                "from_background": false,
                "protect_content": false,
                "scheduling_state": [
                    "@type": "messageSchedulingStateSendAtDate",
                    "send_date": sendDate,
                    "repeat_period": 0
                ]
            ]
        }
        var response = await request(requestBody)
        // Telegram refuses a quote it cannot find in the original (edited
        // since, say). The answer still matters more than the quote.
        if response.string(forKey: "@type") == "error",
           (response.string(forKey: "message") ?? "").uppercased().contains("QUOTE"),
           let replyTo {
            requestBody["reply_to"] = ["@type": "inputMessageReplyToMessage", "message_id": replyTo]
            response = await request(requestBody)
        }
        guard let message = TelegramMessage.fromSendResponse(response) else {
            SendTrace.log("http.sendText.error", chat: chatID, ["response": response.string(forKey: "@type") ?? "?"])
            throw EngineError.invalidTelegramResponse
        }
        // `updateMessageSendSucceeded` can be handled while this request is
        // suspended; the history then refuses the temporary copy.
        let alreadyFinalized = histories[chatID]?.isFinalizedTemporaryID(message.id) ?? false
        let didInsert = upsert(message)
        SendTrace.log("http.sendText.response", chat: chatID, [
            "id": String(message.id), "state": SendTrace.state(message.sendingState),
            "inserted": String(didInsert), "alreadyFinalized": String(alreadyFinalized)
        ])
        await updateChatSummary(with: message, unreadCount: nil)
        let dto = await messageDTO(message)
        if didInsert { await eventHub.publish(ServerEvent(type: "message.created", chatID: String(chatID), message: dto)) }
        return dto
    }

    /// A document, with content-type detection off so Telegram keeps the
    /// original bytes instead of turning a photo or video into a recompressed one.
    static func documentContent(file: [String: Any], caption: Any) -> [String: Any] {
        let formatted: Any = (caption as? String).map {
            ["@type": "formattedText", "text": $0, "entities": []] as [String: Any]
        } ?? caption
        return ["@type": "inputMessageDocument",
                "document": ["@type": "inputDocument", "document": file,
                             "thumbnail": NSNull(), "disable_content_type_detection": true],
                "caption": formatted]
    }

    func sendMedia(chatID: Int64, input: SendMediaInput) async throws -> MessageDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        guard let data = Data(base64Encoded: input.dataBase64), !data.isEmpty,
              data.count <= 64 * 1_024 * 1_024 else { throw EngineError.invalidMedia }
        let safeName = URL(fileURLWithPath: input.fileName).lastPathComponent
        guard !safeName.isEmpty, safeName != ".", safeName != ".." else { throw EngineError.invalidMedia }
        let root = try AppPaths.uploadsDirectory()
        let fileURL = root.appendingPathComponent(UUID().uuidString).appendingPathComponent(safeName)
        try AppPaths.createPrivateDirectory(fileURL.deletingLastPathComponent())
        try data.write(to: fileURL, options: [.atomic])
        try FileManager.default.setAttributes([.posixPermissions: NSNumber(value: 0o600)], ofItemAtPath: fileURL.path)
        return try await sendMediaFile(chatID: chatID, fileURL: fileURL, byteCount: data.count, input: input)
    }

    /// Largest file the browser may stream in (Telegram's own limit for an ordinary account).
    static let maxStreamedUploadBytes: Int64 = 2 * 1_000 * 1_024 * 1_024

    /// Sends a file that is already on disk: the shared tail of the small base64 upload and the large streamed upload.
    func sendMediaFile(chatID: Int64, fileURL: URL, byteCount: Int, input: SendMediaInput) async throws -> MessageDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        let safeName = fileURL.lastPathComponent

        let file: [String: Any] = [
            "@type": "inputFileLocal",
            "path": fileURL.path
        ]

        let caption = input.caption ?? ""
        let content: [String: Any]
        let normalizedMimeType = input.mimeType.lowercased()

        var videoNoteDiagnostics: VideoNoteTranscoder.Output?

        if input.asVideoNote == true {
            // A browser recording is a fragmented MP4 (empty `moov`, zero
            // duration). Telegram's server does not accept that as a round
            // message and stores a plain video, so re-encode it first.
            guard normalizedMimeType.hasPrefix("video/") else {
                throw EngineError.invalidVideoNoteFormat
            }
            let settings = await videoNoteSettings()
            let prepared: VideoNoteTranscoder.Output
            do {
                prepared = try await VideoNoteTranscoder.transcode(
                    source: fileURL,
                    destination: fileURL.deletingLastPathComponent().appendingPathComponent("telegram-video-note-\(UUID().uuidString.prefix(8)).mp4"),
                    settings: settings
                )
            } catch {
                SendTrace.log("http.sendVideoNote.transcodeFailed", chat: chatID, [
                    "mime": normalizedMimeType, "bytes": String(byteCount), "error": String(describing: error)
                ])
                throw EngineError.invalidVideoNoteFormat
            }
            videoNoteDiagnostics = prepared

            content = Self.videoNoteContent(prepared)
        } else if input.asFile == true {
            content = Self.documentContent(file: file, caption: caption)
        } else if normalizedMimeType.hasPrefix("image/") {
            content = ["@type": "inputMessagePhoto", "photo": [
                "@type": "inputPhoto", "photo": file, "thumbnail": NSNull(), "video": NSNull(),
                "added_sticker_file_ids": [], "width": 0, "height": 0
            ], "caption": ["@type": "formattedText", "text": caption, "entities": []]]
        } else if normalizedMimeType.hasPrefix("video/") {
            let info = await VideoProbe.inspect(fileURL)
            content = ["@type": "inputMessageVideo", "video": VideoProbe.inputVideo(file: file, info: info),
                       "caption": ["@type": "formattedText", "text": caption, "entities": []]]
        } else if normalizedMimeType.hasPrefix("audio/") && input.asVoice != true {
            // A file the user picked: an audio message that plays and keeps its name.
            let title = URL(fileURLWithPath: safeName).deletingPathExtension().lastPathComponent
            content = ["@type": "inputMessageAudio",
                       "audio": ["@type": "inputAudio", "audio": file, "album_cover_thumbnail": NSNull(),
                                 "duration": 0, "title": title, "performer": ""],
                       "caption": ["@type": "formattedText", "text": caption, "entities": []]]
        } else if normalizedMimeType.hasPrefix("audio/") {
            content = ["@type": "inputMessageVoiceNote", "voice_note": [
                "@type": "inputVoiceNote", "voice_note": file, "duration": input.duration ?? 0, "waveform": ""
            ], "caption": ["@type": "formattedText", "text": caption, "entities": []],
            "self_destruct_type": NSNull()]
        } else {
            content = ["@type": "inputMessageDocument", "document": ["@type": "inputDocument", "document": file,
                       "thumbnail": NSNull(), "disable_content_type_detection": false,
                       ], "caption": ["@type": "formattedText", "text": caption, "entities": []]]
        }

        var requestBody: [String: Any] = ["@type": "sendMessage", "chat_id": chatID, "input_message_content": content]
        if let reply = input.replyToMessageID.flatMap(Int64.init) {
            requestBody["reply_to"] = ["@type": "inputMessageReplyToMessage", "message_id": reply]
        }
        if let note = videoNoteDiagnostics {
            let encodedBytes = (try? FileManager.default.attributesOfItem(atPath: note.video.path)[.size] as? NSNumber)?.intValue ?? 0
            SendTrace.log("http.sendVideoNote.request", chat: chatID, [
                "type": "inputMessageVideoNote", "sourceMime": normalizedMimeType, "sourceBytes": String(byteCount),
                "source": "\(note.sourceWidth)x\(note.sourceHeight)", "length": String(note.length),
                "duration": String(note.duration), "encodedBytes": String(encodedBytes),
                "thumbnail": note.thumbnail.map { "\($0.width)x\($0.height)" } ?? "-"
            ])
        }
        let response = try await requestThrowing(requestBody)
        guard let message = TelegramMessage.fromSendResponse(response) else { throw EngineError.invalidTelegramResponse }
        if videoNoteDiagnostics != nil {
            // TDLib answers with a local copy; the server's verdict arrives
            // later in `updateMessageSendSucceeded` (see its content type).
            SendTrace.log("http.sendVideoNote.response", chat: chatID, [
                "response": response.string(forKey: "@type") ?? "?",
                "content": response.dictionary(forKey: "content")?.string(forKey: "@type") ?? "?",
                "id": String(message.id), "state": SendTrace.state(message.sendingState)
            ])
        }
        _ = upsert(message)
        await updateChatSummary(with: message, unreadCount: nil)
        let dto = await messageDTO(message)
        await eventHub.publish(ServerEvent(type: "message.created", chatID: String(chatID), message: dto))
        return dto
    }

    func sendAlbum(chatID: Int64, input: SendAlbumInput) async throws -> [MessageDTO] {
        guard authorization.state == "ready" else {
            throw EngineError.telegramNotReady
        }

        let asFile = input.asFile == true
        guard AlbumSendRequest.accepts(input.files.map(\.mimeType), asFile: asFile) else {
            throw EngineError.invalidMedia
        }

        let root = try AppPaths.uploadsDirectory()

        var contents: [[String: Any]] = []
        var totalBytes = 0

        for (index, item) in input.files.enumerated() {
            guard let data = Data(base64Encoded: item.dataBase64),
                  !data.isEmpty,
                  data.count <= 64 * 1_024 * 1_024 else {
                throw EngineError.invalidMedia
            }

            totalBytes += data.count
            guard totalBytes <= (asFile ? 64 : 48) * 1_024 * 1_024 else {
                throw EngineError.invalidMedia
            }

            let safeName = URL(fileURLWithPath: item.fileName).lastPathComponent
            guard !safeName.isEmpty, safeName != ".", safeName != ".." else {
                throw EngineError.invalidMedia
            }

            let fileURL = root
                .appendingPathComponent(UUID().uuidString)
                .appendingPathComponent(safeName)

            try AppPaths.createPrivateDirectory(fileURL.deletingLastPathComponent())
            try data.write(to: fileURL, options: [.atomic])
            try FileManager.default.setAttributes(
                [.posixPermissions: NSNumber(value: 0o600)],
                ofItemAtPath: fileURL.path
            )

            let file: [String: Any] = [
                "@type": "inputFileLocal",
                "path": fileURL.path
            ]

            // Одна общая подпись, только у первого элемента альбома.
            let caption = index == 0 ? (input.caption ?? "") : ""
            let formatted: [String: Any] = [
                "@type": "formattedText",
                "text": caption,
                "entities": []
            ]

            let content: [String: Any]

            if asFile {
                content = Self.documentContent(file: file, caption: formatted)
            } else if item.mimeType.lowercased().hasPrefix("image/") {
                content = [
                    "@type": "inputMessagePhoto",
                    "photo": [
                        "@type": "inputPhoto",
                        "photo": file,
                        "thumbnail": NSNull(),
                        "video": NSNull(),
                        "added_sticker_file_ids": [],
                        "width": 0,
                        "height": 0
                    ],
                    "caption": formatted
                ]
            } else {
                let info = await VideoProbe.inspect(fileURL)
                content = [
                    "@type": "inputMessageVideo",
                    "video": VideoProbe.inputVideo(file: file, info: info),
                    "caption": formatted
                ]
            }

            contents.append(content)
        }

        let reply = input.replyToMessageID.flatMap(Int64.init)
        let response = try await requestThrowing(
            AlbumSendRequest.make(
                chatID: chatID,
                contents: contents,
                replyTo: reply
            )
        )

        let rawMessages = response.array(forKey: "messages") ?? []
        let messages = rawMessages.compactMap { raw -> TelegramMessage? in
            guard let object = raw as? [String: Any] else { return nil }
            return TelegramMessage.fromSendResponse(object)
        }

        guard messages.count == contents.count else {
            throw EngineError.invalidTelegramResponse
        }

        var result: [MessageDTO] = []

        for message in messages {
            let inserted = upsert(message)
            let dto = await messageDTO(message)
            result.append(dto)

            if inserted {
                await eventHub.publish(ServerEvent(
                    type: "message.created",
                    chatID: String(chatID),
                    message: dto
                ))
            }
        }

        if let last = messages.last {
            await updateChatSummary(with: last, unreadCount: nil)
        }

        return result
    }

    func toggleReaction(chatID: Int64, messageID: Int64, input: ReactionInput) async throws {
        guard let request = (input.isChosen
            ? TelegramReactionRequest.remove(chatID: chatID, messageID: messageID, reaction: .emoji(input.emoji))
            : TelegramReactionRequest.add(chatID: chatID, messageID: messageID, reaction: .emoji(input.emoji))) else {
            throw EngineError.invalidMedia
        }
        _ = try await requestThrowing(request)
        await refreshMessage(chatID: chatID, messageID: messageID)
    }

    /// Where one file stands, straight from TDLib.
    func fileStatus(fileID: Int64) async throws -> FileProgressDTO {
        guard authorization.state == "ready", fileID > 0 else { throw EngineError.telegramNotReady }
        let response = try await requestThrowing(["@type": "getFile", "file_id": fileID])
        return FileProgressDTO(try parseFile(response))
    }

    /// Starts a download and returns at once. Progress then arrives as
    /// `media.progress` events, so the browser can draw it instead of waiting
    /// silently on one long request.
    func startDownload(fileID: Int64) async throws -> FileProgressDTO {
        guard authorization.state == "ready", fileID > 0 else { throw EngineError.telegramNotReady }
        let current = try parseFile(try await requestThrowing(["@type": "getFile", "file_id": fileID]))
        if current.isDownloaded { return FileProgressDTO(current) }
        guard current.canBeDownloaded else { throw EngineError.mediaUnavailable }
        watchedDownloads.insert(fileID)
        let response = try await requestThrowing([
            "@type": "downloadFile", "file_id": fileID, "priority": 32,
            "offset": 0, "limit": 0, "synchronous": false
        ])
        return FileProgressDTO(try parseFile(response))
    }

    /// Stops a download the user no longer wants. What was already fetched
    /// stays in TDLib's cache, so starting again resumes rather than restarts.
    func cancelDownload(fileID: Int64) async throws -> FileProgressDTO {
        guard authorization.state == "ready", fileID > 0 else { throw EngineError.telegramNotReady }
        _ = try await requestThrowing(["@type": "cancelDownloadFile", "file_id": fileID, "only_if_pending": false])
        watchedDownloads.remove(fileID)
        return FileProgressDTO(try parseFile(try await requestThrowing(["@type": "getFile", "file_id": fileID])))
    }

    func media(fileID: Int64) async throws -> MediaFileResponse {
        let (file, resolved) = try await downloadedMedia(fileID: fileID, timeout: 90)

        let attributes = try FileManager.default.attributesOfItem(atPath: resolved.path)
        let size = (attributes[.size] as? NSNumber)?.intValue ?? 0

        guard size > 0, size <= 100 * 1_024 * 1_024 else {
            throw EngineError.mediaTooLarge
        }

        let data = try Data(contentsOf: resolved)
        let mimeType = Self.inferredMediaMimeType(file: file, url: resolved, data: data)
        let fileName = Self.inferredMediaFileName(file: file, url: resolved, mimeType: mimeType)

        return MediaFileResponse(
            data: data,
            mimeType: mimeType,
            fileName: fileName
        )
    }

    /// A Telegram file on disk for a history export: downloaded if it has to
    /// be, never read into memory, with the name a person would give it.
    func exportMediaFile(fileID: Int64) async throws -> (url: URL, fileName: String) {
        let (file, url) = try await downloadedMedia(fileID: fileID, timeout: 900)
        let head = (try? FileHandle(forReadingFrom: url)).flatMap { handle -> Data? in
            defer { try? handle.close() }
            return try? handle.read(upToCount: 16)
        } ?? Data()
        let mimeType = Self.inferredMediaMimeType(file: file, url: url, data: head)
        return (url, Self.inferredMediaFileName(file: file, url: url, mimeType: mimeType))
    }

    /// Downloads a file through TDLib (waiting up to `timeout`) and returns its
    /// local copy, only from the folders this app may serve.
    private func downloadedMedia(fileID: Int64, timeout: TimeInterval) async throws -> (TelegramMediaFile, URL) {
        guard authorization.state == "ready", fileID > 0 else {
            throw EngineError.telegramNotReady
        }

        let response = try await requestThrowing([
            "@type": "getFile",
            "file_id": fileID
        ])

        var file = try parseFile(response)

        if !file.isDownloaded {
            _ = try await requestThrowing([
                "@type": "downloadFile",
                "file_id": fileID,
                "priority": 16,
                "offset": 0,
                "limit": 0,
                "synchronous": false
            ])

            let deadline = Date().addingTimeInterval(timeout)

            while Date() < deadline {
                try await Task.sleep(for: .milliseconds(350))

                let updated = try await requestThrowing([
                    "@type": "getFile",
                    "file_id": fileID
                ])

                file = try parseFile(updated)

                if file.isDownloaded {
                    break
                }
            }
        }

        guard file.isDownloaded, let path = file.localPath else {
            throw EngineError.mediaUnavailable
        }

        let directories = try AppPaths.telegramDirectory()
        let filesRoot = directories.files.standardizedFileURL.path + "/"
        let profilePhotosRoot = directories.database
            .appendingPathComponent("profile_photos", isDirectory: true)
            .standardizedFileURL.path + "/"

        let uploadsRoot = try AppPaths.uploadsDirectory().standardizedFileURL.path + "/"

        let resolved = URL(fileURLWithPath: path).standardizedFileURL
        guard Self.isServableMediaPath(resolved.path, roots: [filesRoot, profilePhotosRoot, uploadsRoot]) else {
            throw EngineError.mediaUnavailable
        }
        return (file, resolved)
    }

    /// TDLib keeps the original path of media sent from this app (our
    /// `Uploads` folder) as the file's local copy, so it must be servable too.
    static func isServableMediaPath(_ path: String, roots: [String]) -> Bool {
        let standardized = URL(fileURLWithPath: path).standardizedFileURL.path
        return roots.contains { root in
            let prefix = root.hasSuffix("/") ? root : root + "/"
            return standardized.hasPrefix(prefix)
        }
    }

    static func videoNoteContent(_ note: VideoNoteTranscoder.Output) -> [String: Any] {
        let thumbnail: Any = note.thumbnail.map { thumb -> [String: Any] in
            [
                "@type": "inputThumbnail",
                "thumbnail": ["@type": "inputFileLocal", "path": thumb.url.path],
                "width": thumb.width,
                "height": thumb.height
            ]
        } ?? NSNull()
        return [
            "@type": "inputMessageVideoNote",
            "video_note": [
                "@type": "inputVideoNote",
                "video_note": ["@type": "inputFileLocal", "path": note.video.path],
                "thumbnail": thumbnail,
                "duration": note.duration,
                "length": note.length
            ],
            "self_destruct_type": NSNull()
        ]
    }

    private func videoNoteSettings() async -> VideoNoteTranscoder.Settings {
        func option(_ name: String) async -> Int? {
            let response = await request(["@type": "getOption", "name": name])
            guard response.string(forKey: "@type") == "optionValueInteger" else { return nil }
            return response["value"].flatMap(Self.int64Value).map(Int.init)
        }
        return .fromTelegramOptions(
            length: await option("suggested_video_note_length"),
            videoKbps: await option("suggested_video_note_video_bitrate"),
            audioKbps: await option("suggested_video_note_audio_bitrate")
        )
    }

    private func parseFile(_ response: [String: Any]) throws -> TelegramMediaFile {
        guard let file = TelegramMediaFile.fromFileObject(
            response.dictionary(forKey: "file") ?? response
        ) else {
            throw EngineError.mediaUnavailable
        }

        return file
    }


    private static func inferredMediaMimeType(
        file: TelegramMediaFile,
        url: URL,
        data: Data
    ) -> String {
        let declared = file.mimeType
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()

        if declared.isEmpty == false && declared != "application/octet-stream" {
            return declared
        }

        let bytes = [UInt8](data.prefix(12))

        if Array(bytes.prefix(3)) == [0xFF, 0xD8, 0xFF] {
            return "image/jpeg"
        }

        if Array(bytes.prefix(8)) == [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] {
            return "image/png"
        }

        if bytes.count >= 12,
           String(bytes: bytes[0..<4], encoding: .ascii) == "RIFF",
           String(bytes: bytes[8..<12], encoding: .ascii) == "WEBP" {
            return "image/webp"
        }

        if Array(bytes.prefix(6)) == Array("GIF87a".utf8)
            || Array(bytes.prefix(6)) == Array("GIF89a".utf8) {
            return "image/gif"
        }

        switch url.pathExtension.lowercased() {
        case "jpg", "jpeg": return "image/jpeg"
        case "png": return "image/png"
        case "webp": return "image/webp"
        case "gif": return "image/gif"
        case "heic": return "image/heic"
        case "mp4": return "video/mp4"
        case "mov": return "video/quicktime"
        case "ogg": return "audio/ogg"
        case "mp3": return "audio/mpeg"
        case "m4a": return "audio/mp4"
        case "pdf": return "application/pdf"
        default: return "application/octet-stream"
        }
    }

    private static func inferredMediaFileName(
        file: TelegramMediaFile,
        url: URL,
        mimeType: String
    ) -> String {
        let current = file.name.trimmingCharacters(in: .whitespacesAndNewlines)

        if current.isEmpty == false && current != "Telegram media" {
            if URL(fileURLWithPath: current).pathExtension.isEmpty,
               let ext = mediaExtension(for: mimeType) {
                return "\(current).\(ext)"
            }
            return current
        }

        let diskName = url.lastPathComponent

        if diskName.isEmpty == false,
           URL(fileURLWithPath: diskName).pathExtension.isEmpty == false {
            return diskName
        }

        if let ext = mediaExtension(for: mimeType) {
            return "telegram-\(file.id).\(ext)"
        }

        return diskName.isEmpty ? "telegram-\(file.id)" : diskName
    }

    private static func mediaExtension(for mimeType: String) -> String? {
        switch mimeType.lowercased() {
        case "image/jpeg": return "jpg"
        case "image/png": return "png"
        case "image/webp": return "webp"
        case "image/gif": return "gif"
        case "image/heic": return "heic"
        case "video/mp4": return "mp4"
        case "video/quicktime": return "mov"
        case "audio/ogg": return "ogg"
        case "audio/mpeg": return "mp3"
        case "audio/mp4": return "m4a"
        case "application/pdf": return "pdf"
        default: return nil
        }
    }

    func updateCRM(chatID: Int64, input: CRMUpdateInput) async throws -> ChatContextDTO {
        let updated = try await repository.updateChat(telegramID: chatID, input: input)
        await publishChat(updated)
        return try await chatContext(chatID: chatID)
    }

    func createTask(chatID: Int64?, input: CreateTaskInput) async throws -> TaskDTO {
        let task = try await repository.createTask(
            telegramID: chatID, title: input.title, dueDate: input.dueDate,
            hasExplicitTime: input.hasExplicitTime ?? false, note: input.note ?? "", priority: input.priority ?? .none
        )
        await eventHub.publish(ServerEvent(type: "crm.updated", chatID: chatID.map(String.init)))
        return TaskDTO(task, chatTitle: chatID.flatMap { chats[$0]?.title })
    }

    func updateTask(id: String, input: UpdateTaskInput) async throws -> TaskDTO {
        var task = input.toggle == true
            ? try await repository.toggleTask(id: id)
            : try await repository.task(id: id)
        if input.title != nil || input.dueDate != nil || input.clearDueDate == true
            || input.hasExplicitTime != nil || input.note != nil || input.priority != nil {
            task = try await repository.updateTask(
                id: id, title: input.title, dueDate: input.dueDate, clearDueDate: input.clearDueDate,
                hasExplicitTime: input.hasExplicitTime, note: input.note, priority: input.priority
            )
        }
        guard let task else { throw EngineError.chatNotFound }
        await eventHub.publish(ServerEvent(type: "crm.updated", chatID: task.telegramChatID.map(String.init)))
        return TaskDTO(task, chatTitle: task.telegramChatID.flatMap { chats[$0]?.title })
    }

    // MARK: - Доступы и полезные ссылки клиента

    func clientAccesses(chatID: Int64) async throws -> [ClientAccessDTO] {
        try await repository.clientAccesses(telegramID: chatID).map { record in
            let password = try KeychainStore.read(Self.accessPasswordAccount(record.id))
            return ClientAccessDTO(record, hasPassword: password?.isEmpty == false)
        }
    }

    func createClientAccess(chatID: Int64, input: ClientAccessInput) async throws -> ClientAccessDTO {
        guard let title = input.title else { throw EngineError.invalidInput }
        let url = try Self.validWebURL(input.url ?? "", allowEmpty: true)
        let record = try await repository.createClientAccess(
            telegramID: chatID, title: title, login: input.login ?? "", url: url, note: input.note ?? ""
        )
        do {
            if let password = input.password, password.isEmpty == false {
                try KeychainStore.save(password, account: Self.accessPasswordAccount(record.id))
            }
        } catch {
            try? await repository.deleteClientAccess(id: record.id)
            throw error
        }
        return ClientAccessDTO(record, hasPassword: input.password?.isEmpty == false)
    }

    func updateClientAccess(id: String, input: ClientAccessInput) async throws -> ClientAccessDTO {
        guard try await repository.clientAccess(id: id) != nil else { throw EngineError.chatNotFound }
        if input.clearPassword == true {
            try KeychainStore.delete(Self.accessPasswordAccount(id))
        } else if let password = input.password, password.isEmpty == false {
            try KeychainStore.save(password, account: Self.accessPasswordAccount(id))
        }
        let url = try input.url.map { try Self.validWebURL($0, allowEmpty: true) }
        let record = try await repository.updateClientAccess(
            id: id, title: input.title, login: input.login, url: url, note: input.note
        )
        let password = try KeychainStore.read(Self.accessPasswordAccount(id))
        return ClientAccessDTO(record, hasPassword: password?.isEmpty == false)
    }

    func clientAccessPassword(id: String) async throws -> SecretValueDTO {
        guard try await repository.clientAccess(id: id) != nil else { throw EngineError.chatNotFound }
        return SecretValueDTO(value: try KeychainStore.read(Self.accessPasswordAccount(id)) ?? "")
    }

    func deleteClientAccess(id: String) async throws {
        try await repository.deleteClientAccess(id: id)
        try KeychainStore.delete(Self.accessPasswordAccount(id))
    }

    func usefulLinks(chatID: Int64) async throws -> [UsefulLinkDTO] {
        try await repository.usefulLinks(telegramID: chatID).map(UsefulLinkDTO.init)
    }

    func createUsefulLink(chatID: Int64, input: UsefulLinkInput) async throws -> UsefulLinkDTO {
        guard let title = input.title, let rawURL = input.url else { throw EngineError.invalidInput }
        let record = try await repository.createUsefulLink(
            telegramID: chatID, title: title, url: Self.validWebURL(rawURL, allowEmpty: false)
        )
        return UsefulLinkDTO(record)
    }

    func updateUsefulLink(id: String, input: UsefulLinkInput) async throws -> UsefulLinkDTO {
        let url = try input.url.map { try Self.validWebURL($0, allowEmpty: false) }
        return UsefulLinkDTO(try await repository.updateUsefulLink(id: id, title: input.title, url: url))
    }

    func deleteUsefulLink(id: String) async throws {
        try await repository.deleteUsefulLink(id: id)
    }

    func focusLinks() async throws -> [FocusLinkDTO] {
        try await repository.focusLinks().map(FocusLinkDTO.init)
    }

    /// A bookmark without a title is named after its site, so pasting a bare
    /// address is enough.
    func createFocusLink(input: FocusLinkInput) async throws -> FocusLinkDTO {
        guard let rawURL = input.url else { throw EngineError.invalidInput }
        let url = try Self.validWebURL(rawURL, allowEmpty: false)
        let typed = (input.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let title = typed.isEmpty ? Self.siteName(of: url) : typed
        return FocusLinkDTO(try await repository.createFocusLink(title: title, url: url))
    }

    func updateFocusLink(id: String, input: FocusLinkInput) async throws -> FocusLinkDTO {
        let url = try input.url.map { try Self.validWebURL($0, allowEmpty: false) }
        return FocusLinkDTO(try await repository.updateFocusLink(
            id: id, title: input.title, url: url, sortOrder: input.sortOrder
        ))
    }

    func deleteFocusLink(id: String) async throws {
        try await repository.deleteFocusLink(id: id)
    }

    static func siteName(of url: String) -> String {
        guard let host = URL(string: url)?.host, host.isEmpty == false else { return url }
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    func deleteTask(id: String) async throws {
        let task = try await repository.task(id: id)
        try await repository.deleteTask(id: id)
        await eventHub.publish(ServerEvent(type: "crm.updated", chatID: task?.telegramChatID.map(String.init)))
    }

    func scheduledMessages(chatID: Int64, fallbackTitle: String? = nil) async -> [ScheduledMessageDTO] {
        let response = await request([
            "@type": "getChatScheduledMessages",
            "chat_id": chatID
        ])

        guard response.string(forKey: "@type") == "messages" else {
            return []
        }

        let now = Date()
        let rawMessages = (response.array(forKey: "messages") ?? [])
            .compactMap { $0 as? [String: Any] }

        let items = rawMessages.compactMap { raw -> ScheduledMessageDTO? in
            guard let message = TelegramMessage.fromMessageObject(raw),
                  let scheduledFor = message.scheduledSendDate,
                  scheduledFor > now
            else {
                return nil
            }

            let trimmedText = message.text
                .trimmingCharacters(in: .whitespacesAndNewlines)

            return ScheduledMessageDTO(
                id: String(message.id),
                chatID: String(chatID),
                chatTitle: chats[chatID]?.title ?? fallbackTitle ?? "Telegram",
                text: trimmedText.isEmpty ? "Медиа-сообщение" : trimmedText,
                scheduledFor: scheduledFor
            )
        }

        return items.sorted {
            $0.scheduledFor < $1.scheduledFor
        }
    }

    /// Focus as the native workspace defines it: today's working chats, what
    /// is asking for attention and why, pinned conversations and folders,
    /// pinned notes, and the day's tasks.
    ///
    /// The calendar and Telegram's scheduled queue are part of native Focus and
    /// are not here yet; they are named as gaps rather than approximated.
    func focusSnapshot() async throws -> FocusDTO {
        let records = try await repository.allChats()
        let folders = try await repository.folders()
        let tasks = try await repository.allTasks()
        let workspaceNotes = try await repository.focusWorkspaceNotes()
        let snapshot = CRMFocusPlanner.build(chats: records, folders: folders, tasks: tasks)
        let openTaskChatIDs = Set(tasks.filter { $0.isCompleted == false }.compactMap(\.telegramChatID))
        let titles = Dictionary(records.map { ($0.telegramID, $0.title) }, uniquingKeysWith: { first, _ in first })

        func dto(_ record: CRMChatRecord) -> ChatDTO {
            ChatDTO(telegram: chats[record.telegramID], crm: record,
                    hasOpenTask: openTaskChatIDs.contains(record.telegramID))
        }
        // Telegram/TDLib remains the single source of truth for scheduled messages.
        var focusScheduledMessages: [ScheduledMessageDTO] = []

        for record in records {
            guard record.visibility == "included",
                  record.isArchived == false,
                  chats[record.telegramID]?.hasScheduledMessages == true
            else {
                continue
            }

            focusScheduledMessages.append(
                contentsOf: await scheduledMessages(
                    chatID: record.telegramID,
                    fallbackTitle: record.title
                )
            )
        }

        focusScheduledMessages.sort {
            $0.scheduledFor < $1.scheduledFor
        }

        let pinnedChatIDs = Set(snapshot.pins.filter { $0.kind == .chat }.map(\.objectID))

        return FocusDTO(
            unreadCount: snapshot.unreadCount,
            workingChats: snapshot.workingChats,
            attentionCount: snapshot.attention.count,
            todayChats: snapshot.todayChats.map(dto),
            attention: snapshot.attention.map {
                FocusAttentionDTO(id: $0.id, chatID: $0.chatID.map(String.init), title: $0.title,
                                  detail: $0.detail, kinds: $0.kinds.map(\.rawValue),
                                  kindTitles: $0.kinds.map(\.title))
            },
            pins: snapshot.pins.map {
                FocusPinDTO(id: $0.id, kind: $0.kind.rawValue, objectID: $0.objectID, title: $0.title)
            },
            pinnedChats: records.filter { pinnedChatIDs.contains(String($0.telegramID)) }.map(dto),
            notes: snapshot.notes.map {
                FocusNoteDTO(id: "note-\($0.chatID)", kind: "chat", chatID: String($0.chatID), chatTitle: $0.chatTitle,
                             text: $0.text, updatedAt: $0.updatedAt)
            },
            workspaceNotes: workspaceNotes.map {
                FocusNoteDTO(id: $0.id, kind: "workspace", chatID: nil, chatTitle: nil, text: $0.text, updatedAt: $0.updatedAt)
            },
            todayTasks: snapshot.todayTasks.map { TaskDTO($0, chatTitle: $0.telegramChatID.flatMap { titles[$0] }) },
            openTasks: snapshot.openTasks.map { TaskDTO($0, chatTitle: $0.telegramChatID.flatMap { titles[$0] }) },
            scheduledMessages: focusScheduledMessages,
            nextActions: FocusNextActionDTO.list(from: records) { [chats] record in
                chats[record.telegramID]?.title ?? record.title
            }
        )
    }

    func shutdown() {
        updateTask?.cancel()
        updateContinuation?.finish()
        client?.closeAndWait()
        client = nil
    }

    private func startClient() async throws {
        guard client == nil else {
            _ = await request(["@type": "getAuthorizationState"])
            return
        }
        let client = TDLibClient()
        let (stream, continuation) = AsyncStream<[String: Any]>.makeStream(bufferingPolicy: .bufferingNewest(512))
        self.client = client
        updateContinuation = continuation
        client.start { update in continuation.yield(update) }
        updateTask = Task { [weak self] in
            for await update in stream {
                await self?.handle(update: update)
            }
        }
        authorization.error = nil
        _ = await request(["@type": "getOption", "name": "version"])
    }

    private func handle(update: [String: Any]) async {
        switch update.string(forKey: "@type") {
        case "updateAuthorizationState":
            guard let state = update.dictionary(forKey: "authorization_state") else { return }
            await applyAuthorizationState(state)
        case "updateActiveEmojiReactions":
            activeEmojiReactions = (update.array(forKey: "emojis") ?? [])
                .compactMap { $0 as? String }
                .filter { $0.isEmpty == false }
                .map(TelegramReactionType.emoji)
        case "updateNewChat":
            guard let raw = update.dictionary(forKey: "chat"), let chat = TelegramChat.fromChatObject(raw) else { return }
            await store(chat)
            if upgradedChats[chat.id] != nil || upgradedChats.values.contains(chat.id) { await migrateUpgradedChats() }
        case "updateUser":
            let user = update.dictionary(forKey: "user") ?? update
            if let myID = myIdentity?.userID, user.int64(forKey: "id") == myID {
                let wasPremium = authorization.isPremium
                applyIdentity(user)
                if wasPremium != authorization.isPremium { await eventHub.publish(ServerEvent(type: "authorization.updated")) }
            }
            await applyUserUpdate(user)
        case "updateNewMessage":
            guard let raw = update.dictionary(forKey: "message"), let message = TelegramMessage.fromMessageObject(raw), !message.isScheduled else { return }
            let didInsert = upsert(message)
            if message.isOutgoing {
                SendTrace.log("td.updateNewMessage", chat: message.chatID, [
                    "id": String(message.id), "state": SendTrace.state(message.sendingState), "inserted": String(didInsert)
                ])
            }
            await updateChatSummary(with: message, unreadCount: nil)
            if didInsert { await eventHub.publish(ServerEvent(type: "message.created", chatID: String(message.chatID), message: await messageDTO(message))) }
            if message.isOutgoing == false, raw.bool(forKey: "contains_unread_mention") == true {
                let item = await mentionFeedItem(message, isUnread: true)
                // Kept, not dropped: rebuilding means one search per group.
                if let cache = mentionFeedCache {
                    mentionFeedCache = (cache.at, [item] + cache.items.filter { $0.id != item.id })
                }
                await eventHub.publish(ServerEvent(type: "mention.created", chatID: String(message.chatID), mention: item))
            }
            if openChatID == message.chatID, message.isOutgoing == false {
                let response = await request([
                    "@type": "viewMessages", "chat_id": message.chatID,
                    "message_ids": [message.id], "force_read": true
                ])
                if response.string(forKey: "@type") != "error" { await refreshChat(message.chatID, unreadCount: 0) }
            }
        case "updateMessageSendSucceeded":
            guard let raw = update.dictionary(forKey: "message"), let message = TelegramMessage.fromMessageObject(raw) else { return }
            let chatID = message.chatID
            let oldID = update.int64(forKey: "old_message_id")
            var replaced = false
            if let oldID {
                var history = histories[chatID] ?? ChatHistory()
                replaced = history.replace(id: oldID, with: message)
                histories[chatID] = history
            } else { upsert(message) }
            SendTrace.log("td.updateMessageSendSucceeded", chat: chatID, [
                "old": oldID.map(String.init) ?? "-", "new": String(message.id), "replaced": String(replaced),
                "content": raw.dictionary(forKey: "content")?.string(forKey: "@type") ?? "?"
            ])
            await eventHub.publish(ServerEvent(
                type: "message.updated",
                chatID: String(chatID),
                message: await messageDTO(message),
                previousMessageID: oldID.map { String($0) }
            ))
        case "updateMessageSendFailed":
            guard let raw = update.dictionary(forKey: "message"), let message = TelegramMessage.fromMessageObject(raw) else { return }
            // TDLib gives the failed message a new temporary identifier too.
            // Without the swap the window kept the old spinner beside it.
            let oldID = update.int64(forKey: "old_message_id")
            if let oldID, oldID != message.id {
                var history = histories[message.chatID] ?? ChatHistory()
                _ = history.replace(id: oldID, with: message)
                histories[message.chatID] = history
            } else { upsert(message) }
            SendTrace.log("td.updateMessageSendFailed", chat: message.chatID, [
                "old": oldID.map(String.init) ?? "-", "new": String(message.id)
            ])
            await eventHub.publish(ServerEvent(
                type: "message.failed",
                chatID: String(message.chatID),
                message: await messageDTO(message),
                previousMessageID: oldID.flatMap { $0 != message.id ? String($0) : nil }
            ))
        case "updateMessageIsPinned":
            guard let chatID = update.int64(forKey: "chat_id") else { return }
            await eventHub.publish(ServerEvent(type: "chat.pins", chatID: String(chatID)))
        case "updateMessageEdited":
            guard let chatID = update.int64(forKey: "chat_id"), let messageID = update.int64(forKey: "message_id") else { return }
            await refreshMessage(chatID: chatID, messageID: messageID)
        case "updateMessageContent":
            guard let chatID = update.int64(forKey: "chat_id"), let messageID = update.int64(forKey: "message_id"),
                  let content = update.dictionary(forKey: "new_content") else { return }
            var history = histories[chatID] ?? ChatHistory()
            _ = history.update(id: messageID) { message in message = message.withContent(content) }
            histories[chatID] = history
            if let message = history.messages.first(where: { $0.id == messageID }) {
                await eventHub.publish(ServerEvent(type: "message.updated", chatID: String(chatID), message: await messageDTO(message)))
            }
        case "updateBasicGroup":
            guard let group = update.dictionary(forKey: "basic_group"), let groupID = group.int64(forKey: "id"),
                  let superID = group.int64(forKey: "upgraded_to_supergroup_id"), superID != 0 else { return }
            upgradedChats[-groupID] = -(1_000_000_000_000 + superID)
            await migrateUpgradedChats()
        case "updateQuickReplyShortcut":
            if let shortcut = update.dictionary(forKey: "shortcut") { storeQuickReply(shortcut) }
        case "updateQuickReplyShortcutDeleted":
            if let id = update.int(forKey: "shortcut_id") { forgetQuickReply(id) }
        case "updateQuickReplyShortcuts":
            if let ids = update.array(forKey: "shortcut_ids")?.compactMap({ ($0 as? NSNumber)?.intValue }) { quickReplyOrder = ids.filter { quickReplyCache[$0] != nil || true } }
        case "updateDeleteMessages":
            guard let chatID = update.int64(forKey: "chat_id") else { return }

            // TDLib can evict messages from its in-memory cache without
            // deleting them from Telegram. Never treat that as a real delete.
            let fromCache = update.bool(forKey: "from_cache") ?? false
            let isPermanent = update.bool(forKey: "is_permanent") ?? false

            if fromCache && !isPermanent {
                return
            }

            let ids = Set((update.array(forKey: "message_ids") ?? []).compactMap(Self.int64Value))
            let temporary = ids.filter { $0 < 0 }
            if !temporary.isEmpty {
                SendTrace.log("td.updateDeleteMessages", chat: chatID, ["temporary": temporary.map(String.init).joined(separator: ",")])
            }
            var history = histories[chatID] ?? ChatHistory()
            _ = history.remove(ids: ids)
            histories[chatID] = history
            for id in ids {
                await eventHub.publish(
                    ServerEvent(
                        type: "message.deleted",
                        chatID: String(chatID),
                        messageID: String(id)
                    )
                )
            }
        case "updateChatReadInbox":
            guard let chatID = update.int64(forKey: "chat_id"), let count = update.int(forKey: "unread_count") else { return }
            await refreshChat(chatID, unreadCount: count)
        case "updateChatReadOutbox":
            if let chatID = update.int64(forKey: "chat_id"), let id = update.int64(forKey: "last_read_outbox_message_id") {
                lastReadOutboxID[chatID] = id
            }
        case "updateChatHasScheduledMessages":
            guard let chatID = update.int64(forKey: "chat_id") else { return }

            await refreshChat(chatID, unreadCount: nil)

            await eventHub.publish(
                ServerEvent(
                    type: "crm.updated",
                    chatID: String(chatID)
                )
            )

        case "updateMessageMentionRead":
            guard let chatID = update.int64(forKey: "chat_id"), let messageID = update.int64(forKey: "message_id") else { return }
            markMentionsRead { $0.chatID == String(chatID) && $0.messageID == String(messageID) }
            if var chat = chats[chatID] {
                chat.unreadMentionCount = update.int(forKey: "unread_mention_count") ?? chat.unreadMentionCount
                chats[chatID] = chat
            }
            await eventHub.publish(ServerEvent(type: "mention.read", chatID: String(chatID), messageID: String(messageID)))
        case "updateChatUnreadMentionCount":
            guard let chatID = update.int64(forKey: "chat_id") else { return }
            if update.int(forKey: "unread_mention_count") == 0 { markMentionsRead { $0.chatID == String(chatID) } }
            if var chat = chats[chatID] {
                chat.unreadMentionCount = update.int(forKey: "unread_mention_count") ?? 0
                chats[chatID] = chat
            }
        case "updateChatTitle", "updateChatLastMessage", "updateChatPosition", "updateChatPermissions", "updateChatAvailableReactions", "updateChatDraftMessage":
            guard let chatID = update.int64(forKey: "chat_id") else { return }
            await refreshChat(chatID, unreadCount: nil)
            if chatID == openChatID {
                await eventHub.publish(ServerEvent(type: "chat.presence", chatID: String(chatID),
                                                   details: await details(chatID: chatID)))
            }
        case "updateSupergroupFullInfo", "updateBasicGroupFullInfo":
            if let chatID = openChatID {
                await eventHub.publish(ServerEvent(type: "chat.presence", chatID: String(chatID),
                                                   details: await details(chatID: chatID)))
            }
        case "updateMessageReactions":
            guard let chatID = update.int64(forKey: "chat_id"), let messageID = update.int64(forKey: "message_id") else { return }
            await refreshMessage(chatID: chatID, messageID: messageID)
        case "updateUserStatus":
            guard let userID = update.int64(forKey: "user_id"),
                  let status = update.dictionary(forKey: "status") else { return }
            applyPresence(userID: userID, status: status)
            // Only a chat currently on screen needs to redraw its header.
            if let chatID = openChatID, chats[chatID]?.privateUserID == userID {
                await eventHub.publish(ServerEvent(type: "chat.presence", chatID: String(chatID),
                                                   details: await details(chatID: chatID)))
            }
        case "updateChatAction":
            guard let chatID = update.int64(forKey: "chat_id") else { return }
            // Telegram says who is typing; in a group that is the whole point.
            let senderID = update.dictionary(forKey: "sender_id")
            let actor: String?
            if senderID?.string(forKey: "@type") == "messageSenderUser", let userID = senderID?.int64(forKey: "user_id") {
                actor = await resolveUserName(userID)
            } else { actor = nil }
            let isCancel = update.dictionary(forKey: "action")?.string(forKey: "@type") == "chatActionCancel"
            await eventHub.publish(ServerEvent(type: isCancel ? "chat.typing.stopped" : "chat.typing",
                                               chatID: String(chatID), actor: actor))
        case "updateFile":
            guard let raw = update.dictionary(forKey: "file"),
                  let file = TelegramMediaFile.fromFileObject(raw) else { return }
            // Avatars and thumbnails stream in constantly; only a file someone
            // explicitly asked for is worth a frame on every browser socket.
            guard watchedDownloads.contains(file.id) else { return }
            if file.isDownloaded || (file.isDownloading == false && file.downloadedSize == 0) {
                watchedDownloads.remove(file.id)
            }
            await eventHub.publish(ServerEvent(
                type: "media.progress", messageID: String(file.id),
                unreadCount: Int(clamping: file.downloadedSize), file: FileProgressDTO(file)
            ))
        default:
            break
        }
    }

    private func applyAuthorizationState(_ raw: [String: Any]) async {
        let state = TelegramAuthorizationState.from(raw)
        authorization.error = nil
        switch state {
        case .waitingForTdlibParameters:
            do { try await sendTdlibParameters() }
            catch { authorization.error = safeError(error) }
            authorization.state = "connecting"
            authorization.prompt = "Подключаем отдельную сессию Telegram…"
        case .waitingForPhoneNumber:
            authorization.state = "waitingForPhoneNumber"
            authorization.prompt = "Введите номер телефона Telegram."
        case .waitingForCode(let pattern):
            authorization.state = "waitingForCode"
            authorization.prompt = pattern.map { "Код отправлен на \($0)." } ?? "Введите код Telegram."
        case .waitingForPassword(let hint):
            authorization.state = "waitingForPassword"
            authorization.prompt = "Введите пароль двухэтапной проверки."
            authorization.hint = hint
        case .waitingForEmailAddress:
            authorization.state = "waitingForEmailAddress"
            authorization.prompt = "Введите адрес электронной почты."
        case .waitingForEmailCode:
            authorization.state = "waitingForEmailCode"
            authorization.prompt = "Введите код из письма."
        case .waitingForRegistration:
            authorization.state = "waitingForRegistration"
            authorization.prompt = "Для этого аккаунта Telegram требуется регистрация."
        case .waitingForOtherDeviceConfirmation:
            authorization.state = "waitingForOtherDeviceConfirmation"
            authorization.prompt = "Подтвердите вход в Telegram на другом устройстве."
        case .ready:
            authorization.state = "ready"
            authorization.prompt = "Telegram подключён."
            authorization.error = nil
            await loadChats()
        case .waitingForPremiumPurchase:
            authorization.state = "waitingForPremiumPurchase"
            authorization.prompt = "Telegram требует Premium для завершения входа."
        case .loggingOut, .closing, .closed:
            authorization.state = "closed"
            authorization.prompt = "Сессия Telegram закрыта."
        case .unknown(let value):
            authorization.state = "unknown"
            authorization.error = "Неизвестное состояние Telegram: \(value)"
        case .notConfigured:
            authorization.state = "needsCredentials"
            authorization.prompt = "Введите Telegram API ID и API hash."
        }
        await eventHub.publish(ServerEvent(type: "authorization.updated"))
    }

    private func sendTdlibParameters() async throws {
        guard let apiIDText = try KeychainStore.read("telegram.api-id"), let apiID = Int(apiIDText),
              let apiHash = try KeychainStore.read("telegram.api-hash"), !apiHash.isEmpty else {
            throw EngineError.invalidCredentials
        }
        let directories = try AppPaths.telegramDirectory()
        let databaseKey = try KeychainStore.databaseKey()
        let response = await request([
            "@type": "setTdlibParameters",
            "database_directory": directories.database.path,
            "files_directory": directories.files.path,
            "database_encryption_key": databaseKey,
            "use_test_dc": false,
            "use_file_database": true,
            "use_chat_info_database": true,
            "use_message_database": true,
            "use_secret_chats": false,
            "api_id": apiID,
            "api_hash": apiHash,
            "system_language_code": "ru",
            "device_model": "MorganCRM Web macOS",
            "application_version": "1.0",
            "enable_storage_optimizer": true
        ])
        if response.string(forKey: "@type") == "error" { throw EngineError.tdlib(response.string(forKey: "message") ?? "TDLib error") }
    }

    private func loadChats() async {
        authorization.accountName = nil
        let load = await request(["@type": "loadChats", "chat_list": ["@type": "chatListMain"], "limit": 200])
        if load.string(forKey: "@type") == "error" {
            authorization.error = load.string(forKey: "message")
            return
        }
        let response = await request(["@type": "getChats", "chat_list": ["@type": "chatListMain"], "limit": 200])
        guard response.string(forKey: "@type") == "chats" else { return }
        let ids = (response.array(forKey: "chat_ids") ?? []).compactMap(Self.int64Value)
        for offset in stride(from: 0, to: ids.count, by: 8) {
            let batch = ids[offset..<min(offset + 8, ids.count)]
            await withTaskGroup(of: Void.self) { group in
                for id in batch { group.addTask { await self.refreshChat(id, unreadCount: nil) } }
            }
        }
        let me = await request(["@type": "getMe"])
        let firstName = me.string(forKey: "first_name") ?? ""
        let lastName = me.string(forKey: "last_name") ?? ""
        authorization.accountName = [firstName, lastName].filter { !$0.isEmpty }.joined(separator: " ")
        applyIdentity(me)
        refreshMentionFeed()
        await eventHub.publish(ServerEvent(type: "authorization.updated"))
    }

    private func refreshChat(_ id: Int64, unreadCount: Int?) async {
        let response = await request(["@type": "getChat", "chat_id": id])
        guard response.string(forKey: "@type") == "chat",
              var chat = TelegramChat.fromChatObject(response) else { return }
        if let unreadCount { chat.unreadCount = unreadCount }
        if let userID = chat.privateUserID, botUserIDs.contains(userID) { chat.kind = .bot }
        await store(chat)
    }

    private func getChat(_ id: Int64) async throws -> TelegramChat {
        if let existing = chats[id] { return existing }
        let response = try await requestThrowing(["@type": "getChat", "chat_id": id])
        guard response.string(forKey: "@type") == "chat", let chat = TelegramChat.fromChatObject(response) else {
            throw EngineError.chatNotFound
        }
        await store(chat)
        return chats[id] ?? chat
    }

    /// A chat object carries no @username; it lives on the user or supergroup.
    private func resolveUsername(for chat: TelegramChat) async -> String? {
        func active(_ object: [String: Any]) -> String? {
            let names = object.dictionary(forKey: "usernames")
            let value = (names?.array(forKey: "active_usernames")?.first as? String) ?? names?.string(forKey: "editable_username")
            return value?.isEmpty == false ? value : nil
        }
        if let userID = chat.privateUserID {
            if let known = userUsernames[userID] { return known }
            let user = await request(["@type": "getUser", "user_id": userID])
            guard user.string(forKey: "@type") == "user" else { return nil }
            let name = active(user)
            userUsernames[userID] = .some(name)
            return name
        }
        if let groupID = chat.supergroupID {
            if let known = supergroupUsernames[groupID] { return known }
            let group = await request(["@type": "getSupergroup", "supergroup_id": groupID])
            guard group.string(forKey: "@type") == "supergroup" else { return nil }
            let name = active(group)
            supergroupUsernames[groupID] = .some(name)
            return name
        }
        return nil
    }

    private func store(_ incoming: TelegramChat) async {
        var chat = incoming
        if chat.username == nil { chat.username = await resolveUsername(for: chat) }
        chats[chat.id] = chat
        do {
            let record = try await repository.syncTelegramChat(chat)
            await eventHub.publish(ServerEvent(type: "chat.updated", chatID: String(chat.id), chat: ChatDTO(telegram: chat, crm: record)))
        } catch {
            authorization.error = safeError(error)
        }
    }

    private func loadHistory(chatID: Int64, cursor: Int64, direction: HistoryDirection, initial: Bool) async throws {
        if initial {
            try await loadInitialHistory(chatID: chatID)
            return
        }
        var history = histories[chatID] ?? ChatHistory()
        if direction == .older && history.isLoadingOlder { return }
        if direction == .newer && history.isLoadingNewer { return }
        if direction == .older { history.isLoadingOlder = true }
        else { history.isLoadingNewer = true }
        histories[chatID] = history
        await eventHub.publish(ServerEvent(type: "history.updated", chatID: String(chatID)))
        let offset = direction == .older ? 0 : -(ChatHistory.pageSize - 1)
        let page: [TelegramMessage]
        do {
            page = try await historyPage(
                chatID: chatID,
                cursor: cursor,
                offset: offset,
                limit: ChatHistory.pageSize,
                onlyLocal: false,
                phase: direction == .older ? "older" : "newer"
            )
        } catch {
            history = histories[chatID] ?? ChatHistory()
            history.isLoadingOlder = false
            history.isLoadingNewer = false
            histories[chatID] = history
            throw error
        }
        history = histories[chatID] ?? ChatHistory()
        if page.isEmpty {
            if direction == .older { history.hasMoreOlder = false }
            else { history.hasMoreNewer = false }
        } else if direction == .older {
            let previousOldest = history.oldestLoadedMessageID
            _ = history.prependOlder(page)
            history.hasMoreOlder = HistoryPaginationPlanner.hasMore(
                pageWasEmpty: page.isEmpty,
                cursorMoved: history.oldestLoadedMessageID != previousOldest
            )
        } else {
            let previousNewest = history.newestLoadedMessageID
            history.appendNewer(page)
            history.hasMoreNewer = HistoryPaginationPlanner.hasMore(
                pageWasEmpty: page.isEmpty,
                cursorMoved: history.newestLoadedMessageID != previousNewest
            )
        }
        history.didLoadInitialPage = true
        history.isLoadingOlder = false
        history.isLoadingNewer = false
        histories[chatID] = history
        await eventHub.publish(ServerEvent(type: "history.updated", chatID: String(chatID)))
    }

    private func loadInitialHistory(chatID: Int64) async throws {
        if let task = initialHistoryTasks[chatID] {
            try await task.value
            return
        }

        let task = Task { [weak self] in
            guard let self else { return }
            try await self.performInitialHistoryLoad(chatID: chatID)
        }
        initialHistoryTasks[chatID] = task
        do {
            try await task.value
            initialHistoryTasks.removeValue(forKey: chatID)
        } catch {
            initialHistoryTasks.removeValue(forKey: chatID)
            throw error
        }
    }

    private func performInitialHistoryLoad(chatID: Int64) async throws {
        var history = histories[chatID] ?? ChatHistory()
        history.isLoadingOlder = true
        histories[chatID] = history
        historyDiagnosticsByChat[chatID] = HistoryDiagnostics(chatID: chatID)
        await eventHub.publish(ServerEvent(type: "history.updated", chatID: String(chatID)))

        do {
            // A local request makes reopening an already cached chat immediate.
            let localPage = try await historyPage(
                chatID: chatID,
                cursor: 0,
                offset: 0,
                limit: ChatHistory.initialPageSize,
                onlyLocal: true,
                phase: "initial_local"
            )
            history = histories[chatID] ?? ChatHistory()
            _ = history.prependOlder(localPage)
            histories[chatID] = history

            // TDLib may return one cached row for a cold session. Start again
            // from the newest edge with network access and advance only after
            // the previous response moved the oldest stable message cursor.
            var cursor: Int64 = 0
            var chainIDs = Set<Int64>()
            var chainNewestID: Int64?
            var requestsMade = 0
            var reachedEnd = false

            while true {
                let networkPage = try await historyPage(
                    chatID: chatID,
                    cursor: cursor,
                    offset: 0,
                    limit: ChatHistory.initialPageSize,
                    onlyLocal: false,
                    phase: "initial_network"
                )
                requestsMade += 1

                let positiveIDs = networkPage.map(\.id).filter { $0 > 0 }
                chainIDs.formUnion(positiveIDs)
                if let newest = positiveIDs.max() { chainNewestID = max(chainNewestID ?? newest, newest) }
                let nextCursor = positiveIDs.min()

                history = histories[chatID] ?? ChatHistory()
                _ = history.prependOlder(networkPage)
                histories[chatID] = history

                switch InitialHistoryPlanner.next(
                    loaded: chainIDs.count,
                    pageWasEmpty: networkPage.isEmpty,
                    requestedCursor: cursor,
                    nextCursor: nextCursor,
                    requestsMade: requestsMade
                ) {
                case .requestNext(let next):
                    cursor = next
                case .finished(let didReachEnd):
                    reachedEnd = didReachEnd
                    if chainIDs.isEmpty == false {
                        _ = history.keepOnlyTraversed(chainIDs, newestInChain: chainNewestID)
                    }
                    history.hasMoreOlder = !reachedEnd
                    history.didLoadInitialPage = true
                    history.isLoadingOlder = false
                    histories[chatID] = history
                    await eventHub.publish(ServerEvent(type: "history.updated", chatID: String(chatID)))
                    return
                }
            }
        } catch {
            history = histories[chatID] ?? ChatHistory()
            history.isLoadingOlder = false
            histories[chatID] = history
            await eventHub.publish(ServerEvent(type: "history.updated", chatID: String(chatID)))
            throw error
        }
    }

    private func historyPage(
        chatID: Int64,
        cursor: Int64,
        offset: Int,
        limit: Int,
        onlyLocal: Bool,
        phase: String
    ) async throws -> [TelegramMessage] {
        let response = await request([
            "@type": "getChatHistory",
            "chat_id": chatID,
            "from_message_id": cursor,
            "offset": offset,
            "limit": limit,
            "only_local": onlyLocal
        ])
        guard response.string(forKey: "@type") != "error" else {
            throw EngineError.tdlib(response.string(forKey: "message") ?? "Не удалось загрузить историю.")
        }
        let raw = (response.array(forKey: "messages") ?? []).compactMap { $0 as? [String: Any] }
        let mapped = raw.compactMap(TelegramMessage.fromMessageObject)
        var diagnostics = historyDiagnosticsByChat[chatID] ?? HistoryDiagnostics(chatID: chatID)
        diagnostics.record(
            raw: raw,
            mapped: mapped,
            limit: limit,
            phase: phase,
            cursor: cursor,
            offset: offset,
            onlyLocal: onlyLocal
        )
        historyDiagnosticsByChat[chatID] = diagnostics
        return mapped
    }

    @discardableResult
    private func upsert(_ message: TelegramMessage) -> Bool {
        var history = histories[message.chatID] ?? ChatHistory()
        let changed = history.upsert(message)
        histories[message.chatID] = history
        return changed
    }

    private func page(_ chatID: Int64) async -> MessagePageDTO {
        let history = histories[chatID] ?? ChatHistory()
        var messages: [MessageDTO] = []
        messages.reserveCapacity(history.messages.count)
        for message in history.messages { messages.append(await messageDTO(message)) }
        return MessagePageDTO(chatID: String(chatID), messages: messages,
                              hasOlder: history.hasMoreOlder, hasNewer: history.hasMoreNewer,
                              oldestID: history.oldestLoadedMessageID.map(String.init),
                              newestID: history.newestLoadedMessageID.map(String.init))
    }

    private func markReadIfNeeded(_ chatID: Int64) async {
        guard let chat = chats[chatID], chat.unreadCount > 0 else { return }
        let ids = (histories[chatID]?.messages ?? []).map(\.id).filter { $0 > 0 }
        guard !ids.isEmpty else { return }
        let response = await request([
            "@type": "viewMessages", "chat_id": chatID,
            "message_ids": ids, "force_read": true
        ])
        if response.string(forKey: "@type") != "error" { await refreshChat(chatID, unreadCount: 0) }
    }

    private func updateChatSummary(with message: TelegramMessage, unreadCount: Int?) async {
        guard var chat = chats[message.chatID] else { return }
        chat.lastMessagePreview = message.text
        chat.lastMessageAt = message.date
        if let unreadCount { chat.unreadCount = unreadCount }
        chats[message.chatID] = chat
        await store(chat)
    }

    private func applyUserUpdate(_ update: [String: Any]) async {
        guard let userID = update.int64(forKey: "id") else { return }
        if let name = Self.displayName(fromUser: update) { userNames[userID] = name }
        let names = update.dictionary(forKey: "usernames")
        let handle = (names?.array(forKey: "active_usernames")?.first as? String) ?? names?.string(forKey: "editable_username")
        if update.dictionary(forKey: "usernames") != nil {
            let clean = handle?.isEmpty == false ? handle : nil
            if userUsernames[userID] != .some(clean) {
                userUsernames[userID] = .some(clean)
                for (_, var chat) in chats where chat.privateUserID == userID && chat.username != clean {
                    chat.username = clean
                    await store(chat)
                }
            }
        }
        if let status = update.dictionary(forKey: "status") { applyPresence(userID: userID, status: status) }
        guard update.bool(forKey: "is_bot") == true else { return }
        botUserIDs.insert(userID)
        for (id, var chat) in chats where chat.privateUserID == userID {
            chat.kind = .bot
            await store(chat)
            chats[id] = chat
        }
    }

    private func refreshMessage(chatID: Int64, messageID: Int64) async {
        let response = await request(["@type": "getMessage", "chat_id": chatID, "message_id": messageID])
        guard response.string(forKey: "@type") == "message", let message = TelegramMessage.fromMessageObject(response) else { return }
        upsert(message)
        await eventHub.publish(ServerEvent(type: "message.updated", chatID: String(chatID), message: await messageDTO(message)))
    }

    /// Moves CRM work from a basic group to the supergroup it became, once both are known.
    func migrateUpgradedChats() async {
        for (old, new) in upgradedChats {
            guard let moved = try? await repository.migrateChat(from: old, to: new) else { continue }
            if moved, let record = try? await repository.chat(telegramID: new) {
                await eventHub.publish(ServerEvent(type: "chat.updated", chatID: String(new), chat: ChatDTO(telegram: chats[new], crm: record)))
            }
        }
    }

    func requestThrowing(_ request: [String: Any]) async throws -> [String: Any] {
        let response = await self.request(request)
        if response.string(forKey: "@type") == "error" {
            throw EngineError.tdlib(response.string(forKey: "message") ?? "Ошибка Telegram")
        }
        return response
    }

    private static func accessPasswordAccount(_ id: String) -> String { "crm.client-access.\(id).password" }

    private static func validWebURL(_ raw: String, allowEmpty: Bool) throws -> String {
        let value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if allowEmpty, value.isEmpty { return "" }
        guard let url = URL(string: value), let scheme = url.scheme?.lowercased(),
              ["http", "https"].contains(scheme), url.host?.isEmpty == false else {
            throw EngineError.invalidInput
        }
        return url.absoluteString
    }

    /// Like `request`, but stops waiting after `seconds`. TDLib still answers
    /// later; that late answer is simply dropped.
    private func request(_ body: [String: Any], within seconds: Double) async -> [String: Any] {
        let gate = ResumeOnce()
        return await withCheckedContinuation { continuation in
            Task {
                let response = await self.request(body)
                if gate.claim() { continuation.resume(returning: response) }
            }
            Task {
                try? await Task.sleep(for: .seconds(seconds))
                if gate.claim() { continuation.resume(returning: ["@type": "error", "code": 408, "message": "TDLib не ответила вовремя."]) }
            }
        }
    }

    func request(_ request: [String: Any]) async -> [String: Any] {
        guard let client else { return ["@type": "error", "code": -1, "message": "TDLib ещё не запущена."] }
        return await withCheckedContinuation { continuation in
            guard client.send(request, completion: { response in continuation.resume(returning: response) }) != nil else {
                continuation.resume(returning: ["@type": "error", "code": -1, "message": "Не удалось отправить запрос в TDLib."])
                return
            }
        }
    }

    private static func int64Value(_ value: Any) -> Int64? {
        if let number = value as? NSNumber { return number.int64Value }
        if let string = value as? String { return Int64(string) }
        return nil
    }

    private func safeError(_ error: Error) -> String {
        if let engineError = error as? EngineError { return engineError.localizedDescription }
        if error is KeychainStore.KeychainError { return "Не удалось безопасно сохранить настройки Telegram в Keychain." }
        return "Не удалось выполнить действие. Проверьте соединение и повторите попытку."
    }


    // MARK: - Упоминания и люди

    private func applyIdentity(_ me: [String: Any]) {
        guard me.string(forKey: "@type") == "user", let userID = me.int64(forKey: "id") else { return }
        let usernames = me.dictionary(forKey: "usernames")
        let username = (usernames?.array(forKey: "active_usernames")?.first as? String)
            ?? usernames?.string(forKey: "editable_username")
        myIdentity = TelegramIdentity(userID: userID, username: username?.isEmpty == false ? username : nil)
        authorization.userID = String(userID)
        authorization.username = myIdentity?.username
        authorization.isPremium = me.bool(forKey: "is_premium") ?? false
    }

    private func ensureIdentity() async {
        guard myIdentity == nil else { return }
        applyIdentity(await request(["@type": "getMe"]))
    }

    /// Mentions of people without a username. `@username` needs nothing:
    /// Telegram recognises it in plain text on its own.
    private static func mentionEntities(_ mentions: [MentionInput], in text: String) -> [[String: Any]] {
        let length = (text as NSString).length
        return mentions.compactMap { mention in
            guard let userID = Int64(mention.userID), mention.offset >= 0, mention.length > 0,
                  mention.offset + mention.length <= length else { return nil }
            return [
                "@type": "textEntity", "offset": mention.offset, "length": mention.length,
                "type": ["@type": "textEntityTypeMentionName", "user_id": userID]
            ]
        }
    }

    private func mentionFeedItem(_ message: TelegramMessage, isUnread: Bool) async -> MentionFeedItemDTO {
        let dto = await messageDTO(message)
        let chat = chats[message.chatID]
        return MentionFeedItemDTO(
            id: "\(message.chatID):\(message.id)",
            chatID: String(message.chatID),
            chatTitle: chat?.title ?? "Чат Telegram",
            chatAvatarFileID: chat?.avatarFileID.map(String.init),
            messageID: String(message.id),
            senderUserID: dto.senderUserID,
            senderName: dto.senderName,
            text: dto.text.isEmpty ? (dto.media?.name ?? "Вложение") : dto.text,
            mentions: dto.text.isEmpty ? [] : dto.mentions,
            date: message.date,
            isUnread: isUnread,
            kind: dto.mentionsMe ? "mention" : "reply"
        )
    }

    /// Recent messages that mention you, across the working groups and every
    /// group where Telegram still holds an unread mention for you.
    ///
    /// Telegram has no account-wide mention search, so this asks each group
    /// once with `searchMessagesFilterMention` — the same list Telegram's own
    /// «@» button walks — and keeps the newest.
    func mentionFeed() async throws -> [MentionFeedItemDTO] {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        // Stale-while-revalidate: Focus never waits on a pass it already has
        // an answer for. Live mentions keep the cached list current between
        // rebuilds; the rebuild only catches what arrived while offline.
        if let cache = mentionFeedCache {
            if Date().timeIntervalSince(cache.at) > 120 { _ = refreshMentionFeed() }
            return cache.items
        }
        return try await refreshMentionFeed().value
    }

    /// Starts a rebuild, or joins the one already running. Called once at
    /// startup too, so the list is usually ready before Focus is opened.
    @discardableResult
    private func refreshMentionFeed() -> Task<[MentionFeedItemDTO], Error> {
        if let running = mentionFeedTask { return running }
        let task = Task { () throws -> [MentionFeedItemDTO] in
            defer { self.mentionFeedTask = nil }
            let items = try await self.buildMentionFeed(limit: 40)
            self.mentionFeedCache = (Date(), items)
            await self.eventHub.publish(ServerEvent(type: "mentions.updated"))
            return items
        }
        mentionFeedTask = task
        return task
    }

    private func buildMentionFeed(limit: Int) async throws -> [MentionFeedItemDTO] {
        await ensureIdentity()
        let included = Set(try await repository.allChats().filter(\.isIncluded).map(\.telegramID))
        let sources = chats.values
            .filter { $0.kind == .basicGroup || $0.kind == .supergroup }
            .filter { included.contains($0.id) || $0.unreadMentionCount > 0 }
            .map(\.id)

        var found: [(message: TelegramMessage, isUnread: Bool)] = []
        for batchStart in stride(from: 0, to: sources.count, by: 12) {
            let batch = Array(sources[batchStart..<min(batchStart + 12, sources.count)])
            let pages = await withTaskGroup(of: [[String: Any]].self) { group -> [[[String: Any]]] in
                for chatID in batch {
                    group.addTask {
                        // One slow group must not hold the whole list back.
                        let response = await self.request([
                            "@type": "searchChatMessages", "chat_id": chatID, "topic_id": NSNull(), "query": "",
                            "sender_id": NSNull(), "from_message_id": 0, "offset": 0, "limit": 12,
                            "filter": ["@type": "searchMessagesFilterMention"]
                        ], within: 8)
                        return (response.array(forKey: "messages") ?? []).compactMap { $0 as? [String: Any] }
                    }
                }
                var all: [[[String: Any]]] = []
                for await page in group { all.append(page) }
                return all
            }
            for raw in pages.joined() {
                guard let message = TelegramMessage.fromMessageObject(raw), message.isOutgoing == false,
                      message.isScheduled == false else { continue }
                found.append((message, raw.bool(forKey: "contains_unread_mention") == true))
            }
        }

        let newest = found.sorted { $0.message.date > $1.message.date }.prefix(limit)
        var items: [MentionFeedItemDTO] = []
        for entry in newest { items.append(await mentionFeedItem(entry.message, isUnread: entry.isUnread)) }
        return items
    }

    private func markMentionsRead(where matches: (MentionFeedItemDTO) -> Bool) {
        guard let cache = mentionFeedCache else { return }
        mentionFeedCache = (cache.at, cache.items.map { item in
            guard item.isUnread, matches(item) else { return item }
            return MentionFeedItemDTO(
                id: item.id, chatID: item.chatID, chatTitle: item.chatTitle, chatAvatarFileID: item.chatAvatarFileID,
                messageID: item.messageID, senderUserID: item.senderUserID, senderName: item.senderName,
                text: item.text, mentions: item.mentions, date: item.date, isUnread: false, kind: item.kind
            )
        })
    }

    /// Marks every mention in a chat as read, as Telegram's own «@» does.
    func readMentions(chatID: Int64) async throws {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        _ = try await requestThrowing(["@type": "readAllChatMentions", "chat_id": chatID])
        markMentionsRead { $0.chatID == String(chatID) }
    }

    /// The private chat with one person, created on the Telegram side if it
    /// does not exist yet. Nothing is sent: an empty chat is only opened.
    func openPrivateChat(userID: Int64) async throws -> ChatDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        let response = try await requestThrowing(["@type": "createPrivateChat", "user_id": userID, "force": false])
        return try await storeOpened(response)
    }

    /// Whatever a public @username points at: a person, a group or a channel.
    func openPublicChat(username: String) async throws -> ChatDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        let clean = username.trimmingCharacters(in: CharacterSet(charactersIn: "@ ")).lowercased()
        guard clean.isEmpty == false else { throw EngineError.chatNotFound }
        let response = try await requestThrowing(["@type": "searchPublicChat", "username": clean])
        return try await storeOpened(response)
    }

    private func storeOpened(_ response: [String: Any]) async throws -> ChatDTO {
        guard response.string(forKey: "@type") == "chat", let chat = TelegramChat.fromChatObject(response) else {
            throw EngineError.chatNotFound
        }
        await store(chat)
        let record = try await repository.syncTelegramChat(chats[chat.id] ?? chat)
        return ChatDTO(telegram: chats[chat.id] ?? chat, crm: record)
    }

    // MARK: - Каталог CRM

    /// The whole editable vocabulary plus live counts, in one request. The
    /// browser keeps this and resolves every status, folder, tag and label by
    /// identifier, so renaming one thing never has to be echoed everywhere.
    func catalog() async throws -> CRMCatalogDTO {
        let records = try await repository.allChats()
        let folders = try await repository.folders()
        let statuses = try await repository.statuses()
        let tags = try await repository.tags()
        let labels = try await repository.labels()
        let roles = Dictionary(statuses.map { ($0.id, $0.role) }, uniquingKeysWith: { first, _ in first })
        let counts = CRMProjection.counts(chats: records, folders: folders, statusRoles: roles)

        return CRMCatalogDTO(
            folders: folders.filter { $0.isArchived == false }.map {
                CRMFolderDTO(id: $0.id, title: $0.title, color: $0.color, sortOrder: $0.sortOrder,
                             parentID: $0.parentID, isFocusPinned: $0.isFocusPinned, statusIDs: $0.statusIDs,
                             chatCount: counts.chatsByFolder[$0.id] ?? 0,
                             unreadCount: counts.unreadByFolder[$0.id] ?? 0)
            },
            statuses: statuses.map {
                CRMStatusDTO(id: $0.id, title: $0.title, color: $0.color, sortOrder: $0.sortOrder,
                             role: $0.role, isSystem: $0.isSystem, isHidden: $0.isHidden,
                             chatCount: counts.chatsByStatus[$0.id] ?? 0)
            },
            tags: tags.map {
                CRMVocabularyDTO(id: $0.id, title: $0.title, color: $0.color, sortOrder: $0.sortOrder,
                                 chatCount: counts.chatsByTag[$0.id] ?? 0)
            },
            labels: labels.map {
                CRMVocabularyDTO(id: $0.id, title: $0.title, color: $0.color, sortOrder: $0.sortOrder,
                                 chatCount: counts.chatsByLabel[$0.id] ?? 0)
            },
            lanes: CRMLaneCountsDTO(
                working: counts.workingChats, unread: counts.totalUnread, waiting: counts.waiting,
                archived: counts.archived, unsorted: counts.undecided, excluded: counts.excluded,
                focusPinned: counts.focusPinned
            )
        )
    }

    func createFolder(_ input: FolderInput) async throws -> CRMCatalogDTO {
        _ = try await repository.createFolder(title: input.title ?? "", parentID: input.parentID, color: input.color)
        return try await publishedCatalog()
    }

    func updateFolder(id: String, input: FolderInput) async throws -> CRMCatalogDTO {
        // `clearParent` is how a subfolder is promoted to a root folder; a
        // missing `parentID` means "leave the parent alone", which is a
        // different request from "move to the top level".
        let parent: String?? = input.clearParent == true ? .some(nil) : input.parentID.map { Optional($0) }
        _ = try await repository.updateFolder(
            id: id, title: input.title, color: input.color, parentID: parent,
            isFocusPinned: input.isFocusPinned, statusIDs: input.statusIDs
        )
        return try await publishedCatalog()
    }

    func deleteFolder(id: String) async throws -> CRMCatalogDTO {
        let accessIDs = try await repository.projectAccesses(projectID: id).map(\.id)
        try await repository.deleteFolder(id: id)
        for accessID in accessIDs { try? ProjectAccessImportService.removeStoredSecret(for: accessID) }
        return try await publishedCatalog()
    }

    func reorderFolders(ids: [String]) async throws -> CRMCatalogDTO {
        try await repository.reorderFolders(ids: ids)
        return try await publishedCatalog()
    }

    func createStatus(_ input: StatusInput) async throws -> CRMCatalogDTO {
        _ = try await repository.createStatus(title: input.title ?? "", color: input.color)
        return try await publishedCatalog()
    }

    func updateStatus(id: String, input: StatusInput) async throws -> CRMCatalogDTO {
        _ = try await repository.updateStatus(id: id, title: input.title, color: input.color, isHidden: input.isHidden)
        return try await publishedCatalog()
    }

    func deleteStatus(id: String, replacementID: String?) async throws -> CRMCatalogDTO {
        try await repository.deleteStatus(id: id, replacementID: replacementID)
        return try await publishedCatalog()
    }

    func reorderStatuses(ids: [String]) async throws -> CRMCatalogDTO {
        try await repository.reorderStatuses(ids: ids)
        return try await publishedCatalog()
    }

    func createVocabulary(kind: String, input: VocabularyInput) async throws -> CRMCatalogDTO {
        _ = try await repository.createVocabulary(table: Self.vocabularyTable(kind), title: input.title ?? "", color: input.color)
        return try await publishedCatalog()
    }

    func updateVocabulary(kind: String, id: String, input: VocabularyInput) async throws -> CRMCatalogDTO {
        try await repository.updateVocabulary(table: Self.vocabularyTable(kind), id: id, title: input.title, color: input.color)
        return try await publishedCatalog()
    }

    func deleteVocabulary(kind: String, id: String) async throws -> CRMCatalogDTO {
        try await repository.deleteVocabulary(table: Self.vocabularyTable(kind), id: id)
        return try await publishedCatalog()
    }

    /// Adding a chat to MorganCRM or removing it from it. Local bookkeeping
    /// only: Telegram itself is never archived, muted or left because of this.
    func setVisibility(_ input: VisibilityInput) async throws -> [ChatDTO] {
        let ids = input.chatIDs.compactMap(Int64.init)
        guard ids.isEmpty == false else { throw EngineError.chatNotFound }
        let updated = try await repository.setVisibility(input.visibility, telegramIDs: ids)
        for record in updated { await publishChat(record) }
        await eventHub.publish(ServerEvent(type: "catalog.updated"))
        return updated.map { ChatDTO(telegram: chats[$0.telegramID], crm: $0) }
    }

    private static func vocabularyTable(_ kind: String) -> String {
        kind == "labels" ? "crm_labels" : "crm_tags"
    }

    private func publishedCatalog() async throws -> CRMCatalogDTO {
        let catalog = try await catalog()
        await eventHub.publish(ServerEvent(type: "catalog.updated"))
        return catalog
    }

    private func publishChat(_ record: CRMChatRecord) async {
        let hasOpenTask = ((try? await repository.tasks(telegramID: record.telegramID)) ?? [])
            .contains { $0.isCompleted == false }
        await eventHub.publish(ServerEvent(
            type: "chat.updated", chatID: String(record.telegramID),
            chat: ChatDTO(telegram: chats[record.telegramID], crm: record, hasOpenTask: hasOpenTask)
        ))
    }

    // MARK: - Telegram-контекст сообщения

    /// One message in the shape the browser draws, with the sender, the
    /// forward origin and any service event already put into words. Names are
    /// resolved once per person and then cached.
    private func messageDTO(_ message: TelegramMessage) async -> MessageDTO {
        var senderName: String?
        if let userID = message.senderUserID {
            senderName = await resolveUserName(userID)
        } else if let chatID = message.senderChatID {
            senderName = chats[chatID]?.title
        }

        var serviceText: String?
        if let event = message.serviceEvent {
            for userID in event.userIDsToResolve { _ = await resolveUserName(userID) }
            serviceText = TelegramServiceEventResolver.sentence(for: event) { [userNames] id in userNames[id] }
        }

        var forwardedFrom: String?
        if let origin = message.forwardInfo?.origin {
            if let userID = origin.userIDToResolve { forwardedFrom = await resolveUserName(userID) }
            else if let chatID = origin.chatIDToResolve { forwardedFrom = chats[chatID]?.title }
            if forwardedFrom == nil { forwardedFrom = "Пересланное сообщение" }
        }

        return MessageDTO(message, senderName: senderName ?? message.authorSignature,
                          serviceText: serviceText, forwardedFrom: forwardedFrom, me: myIdentity)
    }

    private func resolveUserName(_ userID: Int64) async -> String? {
        if let cached = userNames[userID] { return cached }
        let response = await request(["@type": "getUser", "user_id": userID])
        guard response.string(forKey: "@type") == "user" else { return nil }
        let name = Self.displayName(fromUser: response)
        if let name { userNames[userID] = name }
        if response.bool(forKey: "is_bot") == true { botUserIDs.insert(userID) }
        if let status = response.dictionary(forKey: "status") { applyPresence(userID: userID, status: status) }
        return name
    }

    private static func displayName(fromUser object: [String: Any]) -> String? {
        let parts = [object.string(forKey: "first_name"), object.string(forKey: "last_name")]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { $0.isEmpty == false }
        if parts.isEmpty == false { return parts.joined(separator: " ") }
        if let username = object.dictionary(forKey: "usernames")?.string(forKey: "editable_username") { return "@\(username)" }
        return nil
    }

    /// Telegram's own presence wording. Nothing is invented: when Telegram
    /// hides the exact time it only says «recently», and so does this.
    private func applyPresence(userID: Int64, status: [String: Any]) {
        switch status.string(forKey: "@type") {
        case "userStatusOnline": userPresence[userID] = ("online", nil)
        case "userStatusOffline":
            let seconds = status.int(forKey: "was_online")
            userPresence[userID] = ("lastSeen", seconds.map { Date(timeIntervalSince1970: TimeInterval($0)) })
        case "userStatusRecently": userPresence[userID] = ("recently", nil)
        case "userStatusLastWeek": userPresence[userID] = ("lastWeek", nil)
        case "userStatusLastMonth": userPresence[userID] = ("lastMonth", nil)
        default: userPresence[userID] = ("offline", nil)
        }
    }

    /// The header's Telegram side: presence for a person, member count for a
    /// group, and what this chat allows. Everything here comes from TDLib.
    func details(chatID: Int64) async -> ChatDetailsDTO? {
        let raw = await request(["@type": "getChat", "chat_id": chatID])
        guard raw.string(forKey: "@type") == "chat" else { return chatDetails[chatID] }
        let type = raw.dictionary(forKey: "type")
        let permissions = raw.dictionary(forKey: "permissions")
        let availability = TelegramChatReactionAvailability.from(raw.dictionary(forKey: "available_reactions"))
        var presence: String?
        var lastSeenAt: Date?
        var memberCount: Int?
        var onlineMemberCount: Int?
        var bio: String?
        var isVerified = false
        var canSend = permissions?.bool(forKey: "can_send_basic_messages") ?? true

        switch type?.string(forKey: "@type") {
        case "chatTypePrivate", "chatTypeSecret":
            if let userID = type?.int64(forKey: "user_id") {
                let user = await request(["@type": "getUser", "user_id": userID])
                if user.string(forKey: "@type") == "user" {
                    if let name = Self.displayName(fromUser: user) { userNames[userID] = name }
                    isVerified = user.bool(forKey: "is_verified") == true
                    if let status = user.dictionary(forKey: "status") { applyPresence(userID: userID, status: status) }
                }
                presence = userPresence[userID]?.state
                lastSeenAt = userPresence[userID]?.lastSeen
                let full = await request(["@type": "getUserFullInfo", "user_id": userID])
                bio = full.dictionary(forKey: "bio")?.string(forKey: "text")
            }
        case "chatTypeSupergroup":
            if let supergroupID = type?.int64(forKey: "supergroup_id") {
                let group = await request(["@type": "getSupergroup", "supergroup_id": supergroupID])
                if group.string(forKey: "@type") == "supergroup" {
                    canSend = ChatSendRights.canSend(defaultAllows: canSend, isChannel: type?.bool(forKey: "is_channel") ?? false,
                                                     status: group.dictionary(forKey: "status"))
                }
                let full = await request(["@type": "getSupergroupFullInfo", "supergroup_id": supergroupID])
                memberCount = full.int(forKey: "member_count")
                onlineMemberCount = raw.int(forKey: "online_member_count")
                bio = full.string(forKey: "description")
            }
        case "chatTypeBasicGroup":
            if let groupID = type?.int64(forKey: "basic_group_id") {
                let group = await request(["@type": "getBasicGroup", "basic_group_id": groupID])
                if group.string(forKey: "@type") == "basicGroup" {
                    canSend = ChatSendRights.canSend(defaultAllows: canSend, isChannel: false, status: group.dictionary(forKey: "status"))
                }
                let full = await request(["@type": "getBasicGroupFullInfo", "basic_group_id": groupID])
                memberCount = (full.array(forKey: "members") ?? []).count
                bio = full.string(forKey: "description")
            }
        default:
            break
        }

        let details = ChatDetailsDTO(
            chatID: String(chatID),
            presence: presence,
            lastSeenAt: lastSeenAt,
            memberCount: memberCount,
            onlineMemberCount: onlineMemberCount,
            bio: bio?.isEmpty == false ? bio : nil,
            isVerified: isVerified,
            canSendMessages: canSend,
            canReactToMessages: permissions?.bool(forKey: "can_react_to_messages"),
            availableReactions: Self.emojis(from: availability)
        )
        chatDetails[chatID] = details
        return details
    }

    func participants(chatID: Int64) async throws -> [ChatParticipantDTO] {
        let raw = try await requestThrowing(["@type": "getChat", "chat_id": chatID])
        let type = raw.dictionary(forKey: "type")
        let members: [[String: Any]]
        switch type?.string(forKey: "@type") {
        case "chatTypeBasicGroup":
            guard let groupID = type?.int64(forKey: "basic_group_id") else { return [] }
            let full = try await requestThrowing(["@type": "getBasicGroupFullInfo", "basic_group_id": groupID])
            members = full.array(forKey: "members")?.compactMap { $0 as? [String: Any] } ?? []
        case "chatTypeSupergroup":
            guard let groupID = type?.int64(forKey: "supergroup_id") else { return [] }
            let response = try await requestThrowing([
                "@type": "getSupergroupMembers", "supergroup_id": groupID,
                "filter": ["@type": "supergroupMembersFilterRecent"], "offset": 0, "limit": 100
            ])
            members = response.array(forKey: "members")?.compactMap { $0 as? [String: Any] } ?? []
        default:
            return []
        }

        var result: [ChatParticipantDTO] = []
        for member in members {
            guard let sender = member.dictionary(forKey: "member_id"),
                  sender.string(forKey: "@type") == "messageSenderUser",
                  let userID = sender.int64(forKey: "user_id") else { continue }
            let user = try await requestThrowing(["@type": "getUser", "user_id": userID])
            guard user.string(forKey: "@type") == "user" else { continue }
            let username = user.dictionary(forKey: "usernames")?.array(forKey: "active_usernames")?.first as? String
                ?? user.dictionary(forKey: "usernames")?.string(forKey: "editable_username")
            result.append(ChatParticipantDTO(
                id: String(userID),
                name: Self.displayName(fromUser: user) ?? "Участник",
                username: username,
                avatarFileID: user.dictionary(forKey: "profile_photo")?.dictionary(forKey: "small")?.int(forKey: "id").map(String.init),
                isBot: user.dictionary(forKey: "type")?.string(forKey: "@type") == "userTypeBot"
            ))
        }
        return result
    }

    private static func emojis(from availability: TelegramChatReactionAvailability?) -> [String] {
        guard let availability else { return [] }
        switch availability {
        // `chatAvailableReactionsAll` names no list: the picker then asks
        // Telegram per message instead of inventing a row of emoji here.
        case .all: return []
        case .some(let types, _): return types.filter(\.isSelectable).map(\.displayEmoji)
        }
    }

    /// Every standard reaction enabled by Telegram for this message's chat.
    /// TDLib's message-specific answer remains the authority for an explicit
    /// unavailability reason; otherwise an unrestricted chat gets the full
    /// active catalogue, not only its top/recent suggestions.
    func availableReactions(chatID: Int64, messageID: Int64) async throws -> [ReactionOptionDTO] {
        guard let body = TelegramReactionRequest.availableForMessage(chatID: chatID, messageID: messageID) else {
            throw EngineError.chatNotFound
        }
        let response = try await requestThrowing(body)
        guard TelegramAvailableMessageReactions.unavailabilityReason(from: response) == nil else {
            return []
        }

        let messageSuggestions = TelegramAvailableMessageReactions.orderedTypes(from: response)
        let chat = try await getChat(chatID)
        let catalogue: [TelegramReactionType]

        if let availability = chat.availableReactions {
            switch availability {
            case .some(let reactions, _):
                catalogue = reactions
            case .all:
                catalogue = activeEmojiReactions
            }
        } else {
            catalogue = []
        }

        return Self.uniqueStandardEmojiReactions(messageSuggestions + catalogue)
            .map(ReactionOptionDTO.init)
    }

    private static func uniqueStandardEmojiReactions(
        _ reactions: [TelegramReactionType]
    ) -> [TelegramReactionType] {
        var seen: Set<TelegramReactionType> = []
        return reactions.filter {
            guard case .emoji = $0 else { return false }
            return seen.insert($0).inserted
        }
    }

    // MARK: - Действия над сообщением

    /// Asks TDLib what this one message allows and returns it with the answer
    /// attached. The menu shows an action only once this has come back, so no
    /// edit or delete is ever offered on a guess.
    func messageCapabilities(chatID: Int64, messageID: Int64) async throws -> MessageDTO {
        async let messageResponse = requestThrowing(["@type": "getMessage", "chat_id": chatID, "message_id": messageID])
        async let propertiesResponse = requestThrowing(["@type": "getMessageProperties", "chat_id": chatID, "message_id": messageID])
        let (rawMessage, properties) = try await (messageResponse, propertiesResponse)
        guard rawMessage.string(forKey: "@type") == "message",
              properties.string(forKey: "@type") == "messageProperties",
              let base = TelegramMessage.fromMessageObject(rawMessage) else { throw EngineError.invalidTelegramResponse }
        let message = base.withCapabilities(TelegramMessageCapabilities.from(properties))
        upsert(message)
        return await messageDTO(message)
    }

    // MARK: - Общие материалы чата (медиа, файлы, музыка, голосовые, ссылки, группы)

    private static let sharedFilters: [String: String] = [
        "media": "searchMessagesFilterPhotoAndVideo", "files": "searchMessagesFilterDocument", "music": "searchMessagesFilterAudio",
        "voice": "searchMessagesFilterVoiceAndVideoNote", "links": "searchMessagesFilterUrl", "gifs": "searchMessagesFilterAnimation"
    ]

    /// One page of a chat's shared material of one kind, newest first. `cursor` is the id the last page ended on.
    func sharedMessages(chatID: Int64, kind: String, cursor: Int64?, limit: Int) async throws -> SharedPageDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        guard let filter = Self.sharedFilters[kind] else { throw EngineError.invalidInput }
        let response = await request([
            "@type": "searchChatMessages", "chat_id": chatID, "topic_id": NSNull(), "query": "",
            "sender_id": NSNull(), "from_message_id": cursor ?? 0, "offset": 0, "limit": max(1, min(limit, 60)),
            "filter": ["@type": filter]
        ], within: 12)
        if response.string(forKey: "@type") == "error" {
            throw EngineError.tdlib(response.string(forKey: "message") ?? "Ошибка Telegram")
        }
        var result: [MessageDTO] = []
        for raw in (response.array(forKey: "messages") ?? []).compactMap({ $0 as? [String: Any] }) {
            guard let message = TelegramMessage.fromMessageObject(raw), message.isScheduled == false else { continue }
            result.append(await messageDTO(message))
        }
        let next = response.int64(forKey: "next_from_message_id") ?? 0
        return SharedPageDTO(messages: result, nextCursor: next > 0 ? String(next) : nil, total: response.int(forKey: "total_count") ?? result.count)
    }

    /// How much of each kind the chat holds, for the tab labels.
    func sharedCounts(chatID: Int64) async throws -> SharedCountsDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        var counts: [String: Int] = [:]
        try await withThrowingTaskGroup(of: (String, Int).self) { group in
            for (kind, filter) in Self.sharedFilters {
                group.addTask {
                    let response = await self.request([
                        "@type": "getChatMessageCount", "chat_id": chatID, "topic_id": NSNull(),
                        "filter": ["@type": filter], "return_local": false
                    ], within: 8)
                    return (kind, response.int(forKey: "count") ?? 0)
                }
            }
            for try await (kind, count) in group { counts[kind] = count }
        }
        var groups: Int?
        if let userID = chats[chatID]?.privateUserID {
            let response = await request(["@type": "getGroupsInCommon", "user_id": userID, "offset_chat_id": 0, "limit": 1], within: 8)
            if response.string(forKey: "@type") != "error" { groups = response.int(forKey: "total_count") }
        }
        return SharedCountsDTO(media: counts["media"] ?? 0, files: counts["files"] ?? 0, music: counts["music"] ?? 0, voice: counts["voice"] ?? 0,
                               links: counts["links"] ?? 0, gifs: counts["gifs"] ?? 0, groups: groups)
    }

    /// Groups this person and the signed-in account both belong to.
    func commonGroups(chatID: Int64) async throws -> CommonGroupsDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        guard let userID = chats[chatID]?.privateUserID else { return CommonGroupsDTO(groups: []) }
        let response = await request(["@type": "getGroupsInCommon", "user_id": userID, "offset_chat_id": 0, "limit": 100], within: 10)
        if response.string(forKey: "@type") == "error" {
            throw EngineError.tdlib(response.string(forKey: "message") ?? "Ошибка Telegram")
        }
        let ids = (response.array(forKey: "chat_ids") ?? []).compactMap(Self.int64Value)
        var groups: [CommonGroupDTO] = []
        for id in ids {
            if let known = chats[id] {
                groups.append(CommonGroupDTO(id: String(id), title: known.title, avatarFileID: known.avatarFileID.map(String.init)))
            } else {
                let raw = await request(["@type": "getChat", "chat_id": id], within: 6)
                if let title = raw.string(forKey: "title") { groups.append(CommonGroupDTO(id: String(id), title: title, avatarFileID: nil)) }
            }
        }
        return CommonGroupsDTO(groups: groups)
    }

    /// What is pinned in a chat, newest pin first (the order Telegram shows it in).
    func pinnedMessages(chatID: Int64) async throws -> PinnedMessagesDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        let response = await request([
            "@type": "searchChatMessages", "chat_id": chatID, "topic_id": NSNull(), "query": "",
            "sender_id": NSNull(), "from_message_id": 0, "offset": 0, "limit": 50,
            "filter": ["@type": "searchMessagesFilterPinned"]
        ], within: 10)
        if response.string(forKey: "@type") == "error" {
            throw EngineError.tdlib(response.string(forKey: "message") ?? "Ошибка Telegram")
        }
        var result: [MessageDTO] = []
        for raw in (response.array(forKey: "messages") ?? []).compactMap({ $0 as? [String: Any] }) {
            guard let message = TelegramMessage.fromMessageObject(raw), message.isScheduled == false else { continue }
            result.append(await messageDTO(message))
        }
        return PinnedMessagesDTO(messages: result)
    }

    /// Telegram's speech-to-text. The text arrives later as
    /// `updateMessageContent`; Premium accounts have no weekly limit.
    func transcribeMessage(chatID: Int64, messageID: Int64) async throws {
        _ = try await requestThrowing(["@type": "recognizeSpeech", "chat_id": chatID, "message_id": messageID])
    }

    func pinMessage(chatID: Int64, messageID: Int64) async throws {
        _ = try await requestThrowing([
            "@type": "pinChatMessage",
            "chat_id": chatID,
            "message_id": messageID,
            "disable_notification": false,
            "only_for_self": false,
        ])
    }

    /// Telegram's own forward. A comment goes first as a plain message, the
    /// way the native apps send it, and leaves the destination's draft alone.
    /// `sendCopy` hides the original author (Telegram's "без автора").
    func forwardMessages(chatID: Int64, destinationChatID: Int64, messageIDs: [Int64],
                         comment: String? = nil, sendCopy: Bool = false) async throws {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        if let comment, !comment.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            _ = try await sendText(chatID: destinationChatID, text: comment, replyTo: nil, clearDraft: false)
        }
        _ = try await requestThrowing([
            "@type": "forwardMessages",
            "chat_id": destinationChatID,
            "from_chat_id": chatID,
            "message_ids": messageIDs.sorted(),
            "send_copy": sendCopy,
            "remove_caption": false,
            "only_preview": false,
        ])
    }

    /// Only the official TDLib edit. The rendered message is not patched from
    /// the reply: `updateMessageContent` stays the single source of what is on
    /// screen, exactly as the native app does it.
    func editMessage(chatID: Int64, messageID: Int64, text: String) async throws -> MessageDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard body.isEmpty == false else { throw EngineError.emptyMessage }
        _ = try await requestThrowing([
            "@type": "editMessageText",
            "chat_id": chatID,
            "message_id": messageID,
            "input_message_content": [
                "@type": "inputMessageText",
                "text": ["@type": "formattedText", "text": body, "entities": []],
                "clear_draft": false
            ]
        ])
        return try await messageCapabilities(chatID: chatID, messageID: messageID)
    }

    func editScheduledMessageTime(
        chatID: Int64,
        messageID: Int64,
        scheduledFor: Date
    ) async throws {
        guard authorization.state == "ready" else {
            throw EngineError.telegramNotReady
        }

        guard scheduledFor > Date() else {
            throw EngineError.invalidScheduledDate
        }

        let sendDate = Int(scheduledFor.timeIntervalSince1970)

        _ = try await requestThrowing([
            "@type": "editMessageSchedulingState",
            "chat_id": chatID,
            "message_id": messageID,
            "scheduling_state": [
                "@type": "messageSchedulingStateSendAtDate",
                "send_date": sendDate
            ]
        ])
    }

    /// Deletes through TDLib and waits for its answer. The row disappears on
    /// `updateDeleteMessages`, so a refused delete leaves the history intact
    /// instead of hiding a message that is still there.
    func deleteMessage(chatID: Int64, messageID: Int64, revoke: Bool) async throws {
        try await deleteMessages(chatID: chatID, messageIDs: [messageID], revoke: revoke)
    }

    /// A chat's history for an export, oldest first, straight from Telegram
    /// page by page (not the timeline's loaded window).
    ///
    /// - `messageIDs`: exactly these messages.
    /// - otherwise everything between `from` and `to` (either may be open),
    ///   capped to the newest `limit` when given.
    func exportHistory(
        chatID: Int64, from: Date?, to: Date?, limit: Int?, messageIDs: [Int64]?,
        progress: @Sendable (Int) async -> Void
    ) async throws -> (chatTitle: String, messages: [MessageDTO]) {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        var collected: [TelegramMessage] = []

        if let messageIDs, messageIDs.isEmpty == false {
            for chunk in stride(from: 0, to: messageIDs.count, by: 100).map({ Array(messageIDs[$0..<min($0 + 100, messageIDs.count)]) }) {
                try Task.checkCancellation()
                let response = try await requestThrowing(["@type": "getMessages", "chat_id": chatID, "message_ids": chunk])
                let raw = (response.array(forKey: "messages") ?? []).compactMap { $0 as? [String: Any] }
                collected += raw.compactMap(TelegramMessage.fromMessageObject)
                await progress(collected.count)
            }
        } else {
            var cursor: Int64 = 0
            if let to {
                let found = await request(["@type": "getChatMessageByDate", "chat_id": chatID, "date": Int(to.timeIntervalSince1970)])
                if found.string(forKey: "@type") == "message", let id = found.int64(forKey: "id") { cursor = id }
            }
            var seen = Set<Int64>()
            var emptyPages = 0
            paging: while true {
                try Task.checkCancellation()
                let page = try await historyPage(chatID: chatID, cursor: cursor, offset: 0, limit: 100, onlyLocal: false, phase: "export")
                let fresh = page.filter { seen.insert($0.id).inserted }
                if fresh.isEmpty {
                    // TDLib may answer an empty page while it fetches; ask again once.
                    emptyPages += 1
                    if emptyPages > 1 { break }
                    try await Task.sleep(for: .milliseconds(300))
                    continue
                }
                emptyPages = 0
                for message in fresh.sorted(by: { $0.id > $1.id }) {
                    if let to, message.date > to { continue }
                    if let from, message.date < from { break paging }
                    collected.append(message)
                    if let limit, collected.count >= limit { break paging }
                }
                cursor = fresh.map(\.id).min() ?? cursor
                await progress(collected.count)
            }
        }

        var messages: [MessageDTO] = []
        messages.reserveCapacity(collected.count)
        for message in collected.filter({ $0.isScheduled == false }).sorted(by: { ($0.date, $0.id) < ($1.date, $1.id) }) {
            messages.append(await messageDTO(message))
        }
        await progress(messages.count)
        return (chats[chatID]?.title ?? "Чат", messages)
    }

    /// One TDLib call for a whole selection, so it disappears at once.
    func deleteMessages(chatID: Int64, messageIDs: [Int64], revoke: Bool) async throws {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        guard messageIDs.isEmpty == false else { return }
        _ = try await requestThrowing([
            "@type": "deleteMessages", "chat_id": chatID, "message_ids": messageIDs, "revoke": revoke
        ])
    }

    /// The neighbourhood of one message, for a reply whose target is older
    /// than the loaded window.
    ///
    /// Deliberately a page of its own: it is never merged into the chat's live
    /// history window, so opening an old quote cannot disturb the timeline's
    /// cursors, anchors or scroll position.
    func messageContext(chatID: Int64, messageID: Int64, limit: Int = 11) async throws -> MessagePageDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        let bounded = max(3, min(limit, 31))
        let response = try await requestThrowing([
            "@type": "getChatHistory", "chat_id": chatID, "from_message_id": messageID,
            "offset": -(bounded / 2), "limit": bounded, "only_local": false
        ])
        let raw = (response.array(forKey: "messages") ?? []).compactMap { $0 as? [String: Any] }
        var mapped = raw.compactMap(TelegramMessage.fromMessageObject).filter { $0.isScheduled == false }
        if mapped.contains(where: { $0.id == messageID }) == false {
            let single = try await requestThrowing(["@type": "getMessage", "chat_id": chatID, "message_id": messageID])
            if let message = TelegramMessage.fromMessageObject(single) { mapped.append(message) }
        }
        mapped.sort { $0.id < $1.id }
        var messages: [MessageDTO] = []
        for message in mapped { messages.append(await messageDTO(message)) }
        return MessagePageDTO(
            chatID: String(chatID), messages: messages, hasOlder: false, hasNewer: false,
            oldestID: messages.first?.id, newestID: messages.last?.id
        )
    }

    private enum HistoryDirection { case older, newer }

    enum EngineError: Error, LocalizedError {
        case invalidCredentials
        case invalidAuthorizationInput
        case invalidInput
        case authorizationNotWaiting
        case telegramNotReady
        case emptyMessage
        case invalidScheduledDate
        case invalidMedia
        case invalidVideoNoteFormat
        case mediaUnavailable
        case mediaTooLarge
        case invalidTelegramResponse
        case chatNotFound
        case tdlib(String)

        var errorDescription: String? {
            switch self {
            case .invalidCredentials: "Проверьте Telegram API ID и API hash."
            case .invalidAuthorizationInput: "Заполните поле авторизации."
            case .invalidInput: "Проверьте заполненные поля и URL."
            case .authorizationNotWaiting: "Telegram сейчас не ожидает данные авторизации."
            case .telegramNotReady: "Сначала завершите вход в Telegram."
            case .emptyMessage: "Введите текст сообщения."
            case .invalidScheduledDate: "Выберите время в будущем для отложенного сообщения."
            case .invalidMedia: "Файл пустой, повреждён или слишком большой."
            case .invalidVideoNoteFormat: "Не удалось подготовить Telegram-кружок: macOS не прочитал запись. Запишите видео в MP4 (Chrome или Safari)."
            case .mediaUnavailable: "Файл Telegram пока недоступен."
            case .mediaTooLarge: "Файл больше допустимого размера для просмотра в браузере."
            case .invalidTelegramResponse: "Telegram не вернул сообщение."
            case .chatNotFound: "Чат Telegram не найден."
            case .tdlib(let message): message
            }
        }
    }
}

struct MediaFileResponse: Sendable {
    let data: Data
    let mimeType: String
    let fileName: String
}

private struct HistoryDiagnostics: Sendable {
    let chatID: Int64
    var requestCount = 0
    var requestedLimit = 0
    var rawMessageCount = 0
    var mappedMessageCount = 0
    var contentTypes: [String: Int] = [:]
    var requests: [HistoryRequestDiagnosticsDTO] = []

    mutating func record(
        raw: [[String: Any]],
        mapped: [TelegramMessage],
        limit: Int,
        phase: String,
        cursor: Int64,
        offset: Int,
        onlyLocal: Bool
    ) {
        requestCount += 1
        requestedLimit = limit
        rawMessageCount += raw.count
        mappedMessageCount += mapped.count
        for message in raw {
            let type = message.dictionary(forKey: "content")?.string(forKey: "@type") ?? "missingContent"
            contentTypes[type, default: 0] += 1
        }
        let ids = mapped.map(\.id).filter { $0 > 0 }
        requests.append(HistoryRequestDiagnosticsDTO(
            phase: phase,
            cursor: String(cursor),
            offset: offset,
            onlyLocal: onlyLocal,
            rawMessageCount: raw.count,
            mappedMessageCount: mapped.count,
            oldestID: ids.min().map(String.init),
            newestID: ids.max().map(String.init)
        ))
    }

    func dto(history: ChatHistory) -> HistoryDiagnosticsDTO {
        HistoryDiagnosticsDTO(
            chatID: String(chatID),
            requestCount: requestCount,
            requestedLimit: requestedLimit,
            rawMessageCount: rawMessageCount,
            mappedMessageCount: mappedMessageCount,
            apiMessageCount: history.count,
            contentTypes: contentTypes,
            oldestID: history.oldestLoadedMessageID.map(String.init),
            newestID: history.newestLoadedMessageID.map(String.init),
            requests: requests
        )
    }
}


enum AlbumSendRequest {
    static func accepts(_ mimeTypes: [String], asFile: Bool = false) -> Bool {
        (2...10).contains(mimeTypes.count)
            && (asFile || mimeTypes.allSatisfy {
                let mime = $0.lowercased()
                return mime.hasPrefix("image/") || mime.hasPrefix("video/")
            })
    }

    static func make(
        chatID: Int64,
        contents: [[String: Any]],
        replyTo: Int64?
    ) -> [String: Any] {
        var body: [String: Any] = [
            "@type": "sendMessageAlbum",
            "chat_id": chatID,
            "input_message_contents": contents
        ]

        if let replyTo {
            body["reply_to"] = [
                "@type": "inputMessageReplyToMessage",
                "message_id": replyTo
            ]
        }

        return body
    }
}

/// Lets exactly one of several racers resume a continuation.
private final class ResumeOnce: @unchecked Sendable {
    private let lock = NSLock()
    private var claimed = false

    func claim() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if claimed { return false }
        claimed = true
        return true
    }
}
