import Foundation

struct BotCommandDTO: Codable, Sendable {
    let command: String
    let description: String
}

struct BotMenuButtonDTO: Codable, Sendable {
    let text: String
    let url: String
}

struct BotInfoDTO: Codable, Sendable {
    let isBot: Bool
    let userID: String?
    let name: String?
    let username: String?
    let description: String?
    let commands: [BotCommandDTO]
    /// The bot's own menu button (a Mini App), when it set one.
    let menuButton: BotMenuButtonDTO?
    /// The bot has a main Mini App: the «Open» button in its profile.
    let hasMainWebApp: Bool
    let inlinePlaceholder: String?

    static let notABot = BotInfoDTO(isBot: false, userID: nil, name: nil, username: nil, description: nil, commands: [], menuButton: nil, hasMainWebApp: false, inlinePlaceholder: nil)
}

struct CallbackAnswerDTO: Codable, Sendable {
    let text: String?
    let showAlert: Bool
    let url: String?
}

struct CallbackInput: Decodable, Sendable { let data: String }

struct WebAppInput: Decodable, Sendable {
    /// main, menu, button
    let source: String
    let url: String?
    let messageID: String?
    let theme: String?
}

struct WebAppLaunchDTO: Codable, Sendable {
    let launchID: String
    let url: String
    let title: String
    let botUserID: String
    /// compact, fullSize, fullScreen
    let mode: String
}

extension TelegramEngine {
    /// What a chat's other side is, when it is a bot: its commands, menu button and Mini App.
    func botInfo(chatID: Int64) async throws -> BotInfoDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        guard let userID = try await privateUserID(chatID: chatID) else { return .notABot }
        let user = try await requestThrowing(["@type": "getUser", "user_id": userID])
        guard let type = user.dictionary(forKey: "type"), type.string(forKey: "@type") == "userTypeBot" else { return .notABot }
        let full = try await requestThrowing(["@type": "getUserFullInfo", "user_id": userID])
        let info = full.dictionary(forKey: "bot_info")
        let commands = (info?.array(forKey: "commands") ?? []).compactMap { $0 as? [String: Any] }.compactMap { item -> BotCommandDTO? in
            guard let command = item.string(forKey: "command"), !command.isEmpty else { return nil }
            return BotCommandDTO(command: command, description: item.string(forKey: "description") ?? "")
        }
        var menu: BotMenuButtonDTO?
        if let button = info?.dictionary(forKey: "menu_button"), let url = button.string(forKey: "url"), !url.isEmpty {
            menu = BotMenuButtonDTO(text: button.string(forKey: "text").flatMap { $0.isEmpty ? nil : $0 } ?? "Меню", url: url)
        }
        let username = (user.dictionary(forKey: "usernames")?.array(forKey: "active_usernames") as? [String])?.first
        let name = [user.string(forKey: "first_name"), user.string(forKey: "last_name")].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
        return BotInfoDTO(
            isBot: true, userID: String(userID), name: name.isEmpty ? nil : name, username: username,
            description: info?.string(forKey: "short_description").flatMap { $0.isEmpty ? nil : $0 } ?? info?.string(forKey: "description").flatMap { $0.isEmpty ? nil : $0 },
            commands: commands, menuButton: menu,
            hasMainWebApp: type.bool(forKey: "has_main_web_app") ?? false,
            inlinePlaceholder: type.string(forKey: "inline_query_placeholder").flatMap { $0.isEmpty ? nil : $0 }
        )
    }

    /// Presses an inline callback button. Bots usually answer by editing the message,
    /// which arrives as an ordinary update; the answer here is only the toast or alert.
    func callbackAnswer(chatID: Int64, messageID: Int64, data: String) async throws -> CallbackAnswerDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        guard !data.isEmpty, data.count < 400 else { throw EngineError.invalidInput }
        let response = try await requestThrowing([
            "@type": "getCallbackQueryAnswer", "chat_id": chatID, "message_id": messageID,
            "payload": ["@type": "callbackQueryPayloadData", "data": data] as [String: Any]
        ])
        let text = response.string(forKey: "text").flatMap { $0.isEmpty ? nil : $0 }
        let url = response.string(forKey: "url").flatMap { $0.isEmpty ? nil : $0 }
        return CallbackAnswerDTO(text: text, showAlert: response.bool(forKey: "show_alert") ?? false, url: url)
    }

    /// Opens a Mini App: the bot's main app, its menu button, or a web-app button on a message.
    func openWebApp(chatID: Int64, input: WebAppInput) async throws -> WebAppLaunchDTO {
        guard authorization.state == "ready" else { throw EngineError.telegramNotReady }
        let botID: Int64
        if let raw = input.messageID, let messageID = Int64(raw) {
            // A web-app button belongs to the bot that sent the message.
            let message = try await requestThrowing(["@type": "getMessage", "chat_id": chatID, "message_id": messageID])
            guard let sender = message.dictionary(forKey: "sender_id"), let id = sender.int64(forKey: "user_id") else { throw EngineError.invalidInput }
            botID = id
        } else {
            guard let id = try await privateUserID(chatID: chatID) else { throw EngineError.invalidInput }
            botID = id
        }
        let parameters: [String: Any] = [
            "@type": "webAppOpenParameters",
            "theme": Self.themeParameters(dark: input.theme == "dark"),
            "application_name": "web",
            "mode": ["@type": "webAppOpenModeFullSize"]
        ]
        let title = (try? await botInfo(chatID: chatID).name) ?? "Мини-приложение"
        switch input.source {
        case "main":
            let response = try await requestThrowing([
                "@type": "getMainWebApp", "chat_id": chatID, "bot_user_id": botID, "start_parameter": "", "parameters": parameters
            ])
            guard let url = response.dictionary(forKey: "url")?.string(forKey: "url") else { throw EngineError.invalidTelegramResponse }
            let mode = response.dictionary(forKey: "mode")?.string(forKey: "@type") ?? ""
            // The main app has no launch id: nothing to close afterwards.
            return WebAppLaunchDTO(launchID: "0", url: url, title: title ?? "Мини-приложение", botUserID: String(botID), mode: Self.modeName(mode))
        default:
            var target = input.url?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if target.isEmpty, input.source == "menu" { target = try await botInfo(chatID: chatID).menuButton?.url ?? "" }
            // Telegram marks a menu-button URL with a `menu://` prefix; the address is what follows.
            if target.hasPrefix("menu://") { target = String(target.dropFirst("menu://".count)) }
            guard let parsed = URL(string: target), parsed.scheme?.lowercased() == "https", parsed.host?.isEmpty == false else { throw EngineError.invalidInput }
            let response = try await requestThrowing([
                "@type": "openWebApp", "chat_id": chatID, "bot_user_id": botID, "url": target, "parameters": parameters
            ])
            guard let url = response.dictionary(forKey: "url")?.string(forKey: "url") else { throw EngineError.invalidTelegramResponse }
            let launch = response.int64(forKey: "launch_id") ?? 0
            return WebAppLaunchDTO(launchID: String(launch), url: url, title: title ?? "Мини-приложение", botUserID: String(botID), mode: "fullSize")
        }
    }

    func closeWebApp(launchID: Int64) async {
        guard launchID > 0 else { return }
        _ = await request(["@type": "closeWebApp", "web_app_launch_id": launchID])
    }

    private func privateUserID(chatID: Int64) async throws -> Int64? {
        let chat = try await requestThrowing(["@type": "getChat", "chat_id": chatID])
        guard let type = chat.dictionary(forKey: "type"), type.string(forKey: "@type") == "chatTypePrivate" else { return nil }
        return type.int64(forKey: "user_id")
    }

    private static func modeName(_ type: String) -> String {
        switch type {
        case "webAppOpenModeCompact": "compact"
        case "webAppOpenModeFullScreen": "fullScreen"
        default: "fullSize"
        }
    }

    private static func themeParameters(dark: Bool) -> [String: Any] {
        let colors: [String: Int] = dark
            ? ["background_color": 0x212121, "secondary_background_color": 0x181818, "header_background_color": 0x2c2c2c, "bottom_bar_background_color": 0x2c2c2c,
               "section_background_color": 0x2c2c2c, "section_separator_color": 0x3a3a3a, "text_color": 0xffffff, "accent_text_color": 0x8774e1,
               "section_header_text_color": 0x8d8d8d, "subtitle_text_color": 0xaaaaaa, "destructive_text_color": 0xff595a, "button_color": 0x8774e1, "button_text_color": 0xffffff, "hint_color": 0xaaaaaa, "link_color": 0x8774e1]
            : ["background_color": 0xffffff, "secondary_background_color": 0xf1f1f1, "header_background_color": 0xffffff, "bottom_bar_background_color": 0xffffff,
               "section_background_color": 0xffffff, "section_separator_color": 0xe5e5e5, "text_color": 0x000000, "accent_text_color": 0x2481cc,
               "section_header_text_color": 0x707579, "subtitle_text_color": 0x707579, "destructive_text_color": 0xe53935, "button_color": 0x2481cc, "button_text_color": 0xffffff, "hint_color": 0x707579, "link_color": 0x2481cc]
        var result: [String: Any] = ["@type": "themeParameters"]
        for (key, value) in colors where !["button_color", "button_text_color", "hint_color", "link_color"].contains(key) { result[key] = value }
        return result
    }
}
