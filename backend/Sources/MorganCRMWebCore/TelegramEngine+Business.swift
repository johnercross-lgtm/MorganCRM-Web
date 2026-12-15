import Foundation

/// Telegram Business through TDLib. Everything here needs Telegram Premium.
extension TelegramEngine {
    private func requirePremium() async throws -> [String: Any] {
        let me = await request(["@type": "getMe"])
        guard me.string(forKey: "@type") == "user" else { throw EngineError.telegramNotReady }
        guard me.bool(forKey: "is_premium") == true else {
            throw EngineError.tdlib("Это работает только с Telegram Premium.")
        }
        return me
    }

    func storeQuickReply(_ shortcut: [String: Any]) {
        guard let item = QuickReplyDTO.from(shortcut) else { return }
        quickReplyCache[item.id] = item
        if !quickReplyOrder.contains(item.id) { quickReplyOrder.append(item.id) }
    }

    func forgetQuickReply(_ id: Int) {
        quickReplyCache[id] = nil
        quickReplyOrder.removeAll { $0 == id }
    }

    func businessState() async throws -> BusinessStateDTO {
        let me = await request(["@type": "getMe"])
        guard me.string(forKey: "@type") == "user", let myID = me.int64(forKey: "id") else { throw EngineError.telegramNotReady }
        let premium = me.bool(forKey: "is_premium") == true
        guard premium else {
            return BusinessStateDTO(isPremium: false, shortcuts: [], away: .from(nil), greeting: .from(nil), openingHours: .from(nil))
        }
        _ = await request(["@type": "loadQuickReplyShortcuts"])
        try? await Task.sleep(for: .milliseconds(400))
        let full = await request(["@type": "getUserFullInfo", "user_id": myID])
        let info = full.dictionary(forKey: "business_info")
        let shortcuts = quickReplyOrder.compactMap { quickReplyCache[$0] }
        return BusinessStateDTO(
            isPremium: true, shortcuts: shortcuts,
            away: .from(info?.dictionary(forKey: "away_message_settings")),
            greeting: .from(info?.dictionary(forKey: "greeting_message_settings")),
            openingHours: .from(info?.dictionary(forKey: "opening_hours"))
        )
    }

    func saveAway(_ value: BusinessAwayDTO) async throws {
        _ = try await requirePremium()
        var body: [String: Any] = ["@type": "setBusinessAwayMessageSettings"]
        if value.enabled { body["away_message_settings"] = try value.tdObject() }
        _ = try await requestThrowing(body)
    }

    func saveGreeting(_ value: BusinessGreetingDTO) async throws {
        _ = try await requirePremium()
        var body: [String: Any] = ["@type": "setBusinessGreetingMessageSettings"]
        if value.enabled { body["greeting_message_settings"] = try value.tdObject() }
        _ = try await requestThrowing(body)
    }

    func saveOpeningHours(_ value: BusinessHoursDTO) async throws {
        _ = try await requirePremium()
        var body: [String: Any] = ["@type": "setBusinessOpeningHours"]
        if value.enabled { body["opening_hours"] = try value.tdObject() }
        _ = try await requestThrowing(body)
    }

    func addQuickReply(name: String, text: String) async throws {
        _ = try await requirePremium()
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanName.isEmpty, !body.isEmpty else { throw EngineError.invalidInput }
        if quickReplyCache.values.contains(where: { $0.name.caseInsensitiveCompare(cleanName) == .orderedSame }) {
            throw EngineError.tdlib("Быстрый ответ «\(cleanName)» уже есть.")
        }
        _ = try await requestThrowing(["@type": "checkQuickReplyShortcutName", "name": cleanName])
        _ = try await requestThrowing([
            "@type": "addQuickReplyShortcutMessage", "shortcut_name": cleanName, "reply_to_message_id": 0,
            "input_message_content": [
                "@type": "inputMessageText",
                "text": ["@type": "formattedText", "text": body, "entities": []],
                "clear_draft": false,
            ],
        ])
        try? await Task.sleep(for: .milliseconds(300))
    }

    func deleteQuickReply(id: Int) async throws {
        _ = try await requirePremium()
        _ = try await requestThrowing(["@type": "deleteQuickReplyShortcut", "shortcut_id": id])
        forgetQuickReply(id)
    }

    /// Sends the shortcut's messages to a chat, the way Telegram's "/name" does.
    func sendQuickReply(chatID: Int64, shortcutID: Int) async throws {
        _ = try await requirePremium()
        _ = try await requestThrowing(["@type": "sendQuickReplyShortcutMessages", "chat_id": chatID, "shortcut_id": shortcutID, "sending_id": 0])
    }
}
