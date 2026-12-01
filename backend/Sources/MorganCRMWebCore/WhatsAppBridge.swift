import Foundation

/// WhatsApp chats as clients of the CRM. The WhatsApp bridge (Node, next to this server) holds the
/// messages; this keeps one CRM row per chat, so folders, statuses, tags, tasks, notes, accesses and
/// links work on WhatsApp chats exactly as they do on Telegram ones.
actor WhatsAppBridge {
    /// Chat numbers at or above this are WhatsApp's (the bridge hands them out; Telegram never reaches it).
    static let chatNumberFloor: Int64 = 5_000_000_000_000_000

    static func isWhatsAppChat(_ id: Int64) -> Bool { id >= chatNumberFloor && id < chatNumberFloor * 2 }

    private struct BridgeChat: Decodable {
        let id: String
        let name: String
        let lastAt: Double
        let preview: String
        let unread: Int
    }

    private let repository: CRMRepository
    private let eventHub: EventHub
    private let token: String
    private let port: String
    private var loop: Task<Void, Never>?

    init(repository: CRMRepository, eventHub: EventHub) {
        self.repository = repository
        self.eventHub = eventHub
        let environment = ProcessInfo.processInfo.environment
        token = environment["MORGANCRM_WA_TOKEN"] ?? ""
        port = environment["MORGANCRM_WA_PORT"] ?? "8082"
    }

    var isConfigured: Bool { token.count >= 24 }

    func start() {
        guard isConfigured, loop == nil else { return }
        loop = Task { [weak self] in
            while Task.isCancelled == false {
                await self?.syncOnce()
                try? await Task.sleep(nanoseconds: 10_000_000_000)
            }
        }
    }

    func syncOnce() async {
        guard let url = URL(string: "http://127.0.0.1:\(port)/chats") else { return }
        var request = URLRequest(url: url, timeoutInterval: 8)
        request.setValue(token, forHTTPHeaderField: "x-morgancrm-token")
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let chats = try? JSONDecoder().decode([BridgeChat].self, from: data) else { return }
        for chat in chats {
            guard let id = Int64(chat.id), Self.isWhatsAppChat(id) else { continue }
            let name = chat.name.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let result = try? await repository.upsertExternalChat(
                id: id, title: name.isEmpty ? "WhatsApp" : name, preview: chat.preview,
                lastMessageAt: chat.lastAt > 0 ? Date(timeIntervalSince1970: chat.lastAt / 1000) : nil,
                unreadCount: chat.unread, kind: "whatsapp"
            ), result.changed else { continue }
            let openTasks = ((try? await repository.tasks(telegramID: id)) ?? []).contains { $0.isCompleted == false }
            await eventHub.publish(ServerEvent(
                type: "chat.updated", chatID: String(id),
                chat: ChatDTO(telegram: nil, crm: result.record, hasOpenTask: openTasks)
            ))
        }
    }
}
