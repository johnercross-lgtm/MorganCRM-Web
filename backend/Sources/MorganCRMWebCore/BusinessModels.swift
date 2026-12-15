import Hummingbird
import Foundation

// Telegram Business (free with Premium): quick replies, away and greeting
// messages, opening hours. TDLib is the source of truth; these are the shapes
// the browser sees.

struct QuickReplyDTO: Codable, Sendable, Hashable {
    let id: Int
    let name: String
    let messageCount: Int
    /// Text of the first message, to preview it and to paste into the composer.
    let text: String?
    /// True when the first message is not plain text (photo, file…).
    let hasMedia: Bool

    static func from(_ shortcut: [String: Any]) -> QuickReplyDTO? {
        guard let id = shortcut.int(forKey: "id"), let name = shortcut.string(forKey: "name") else { return nil }
        let content = shortcut.dictionary(forKey: "first_message")?.dictionary(forKey: "content")
        let isText = content?.string(forKey: "@type") == "messageText"
        let text = isText ? content?.dictionary(forKey: "text")?.string(forKey: "text") : nil
        return QuickReplyDTO(id: id, name: name, messageCount: shortcut.int(forKey: "message_count") ?? 1,
                             text: text, hasMedia: content != nil && !isText)
    }
}

/// Who an automatic message goes to. TDLib has flags and chat lists; the CRM
/// offers the presets Telegram's own app shows. Anything else is `custom`:
/// shown, kept as it is, changed only in Telegram.
enum BusinessAudience: String, Codable, Sendable {
    case all, new, existing, contacts, nonContacts, custom

    init(recipients: [String: Any]?) {
        guard let r = recipients else { self = .all; return }
        let custom = (r.array(forKey: "chat_ids")?.isEmpty == false)
            || (r.array(forKey: "excluded_chat_ids")?.isEmpty == false)
            || r.bool(forKey: "exclude_selected") == true
        if custom { self = .custom; return }
        let existing = r.bool(forKey: "select_existing_chats") == true
        let new = r.bool(forKey: "select_new_chats") == true
        let contacts = r.bool(forKey: "select_contacts") == true
        let non = r.bool(forKey: "select_non_contacts") == true
        switch (existing, new, contacts, non) {
        case (true, true, false, false): self = .all
        case (false, true, false, false): self = .new
        case (true, false, false, false): self = .existing
        case (false, false, true, false): self = .contacts
        case (false, false, false, true): self = .nonContacts
        default: self = .custom
        }
    }

    var recipients: [String: Any] {
        [
            "@type": "businessRecipients",
            "chat_ids": [Int64](), "excluded_chat_ids": [Int64](),
            "select_existing_chats": self == .all || self == .existing,
            "select_new_chats": self == .all || self == .new,
            "select_contacts": self == .contacts,
            "select_non_contacts": self == .nonContacts,
            "exclude_selected": false,
        ]
    }
}

struct BusinessAwayDTO: Codable, Sendable {
    var enabled: Bool
    var shortcutID: Int?
    var audience: BusinessAudience
    /// always | outsideHours | custom
    var schedule: String
    var startDate: Int?
    var endDate: Int?
    var offlineOnly: Bool

    static func from(_ settings: [String: Any]?) -> BusinessAwayDTO {
        guard let s = settings else {
            return BusinessAwayDTO(enabled: false, shortcutID: nil, audience: .all, schedule: "always", startDate: nil, endDate: nil, offlineOnly: false)
        }
        let schedule = s.dictionary(forKey: "schedule")
        let kind = schedule?.string(forKey: "@type")
        return BusinessAwayDTO(
            enabled: true, shortcutID: s.int(forKey: "shortcut_id"), audience: BusinessAudience(recipients: s.dictionary(forKey: "recipients")),
            schedule: kind == "businessAwayMessageScheduleOutsideOfOpeningHours" ? "outsideHours" : kind == "businessAwayMessageScheduleCustom" ? "custom" : "always",
            startDate: schedule?.int(forKey: "start_date"), endDate: schedule?.int(forKey: "end_date"),
            offlineOnly: s.bool(forKey: "offline_only") ?? false
        )
    }

    func tdObject() throws -> [String: Any] {
        guard let shortcutID else { throw TelegramEngine.EngineError.invalidInput }
        var scheduleObject: [String: Any]
        switch schedule {
        case "outsideHours": scheduleObject = ["@type": "businessAwayMessageScheduleOutsideOfOpeningHours"]
        case "custom":
            guard let startDate, let endDate, endDate > startDate else { throw TelegramEngine.EngineError.invalidInput }
            scheduleObject = ["@type": "businessAwayMessageScheduleCustom", "start_date": startDate, "end_date": endDate]
        default: scheduleObject = ["@type": "businessAwayMessageScheduleAlways"]
        }
        guard audience != .custom else { throw TelegramEngine.EngineError.invalidInput }
        return ["@type": "businessAwayMessageSettings", "shortcut_id": shortcutID, "recipients": audience.recipients,
                "schedule": scheduleObject, "offline_only": offlineOnly]
    }
}

struct BusinessGreetingDTO: Codable, Sendable {
    var enabled: Bool
    var shortcutID: Int?
    var audience: BusinessAudience
    /// Days without messages after which the greeting is sent again: 7, 14, 21 or 28.
    var inactivityDays: Int

    static func from(_ settings: [String: Any]?) -> BusinessGreetingDTO {
        guard let s = settings else { return BusinessGreetingDTO(enabled: false, shortcutID: nil, audience: .new, inactivityDays: 7) }
        return BusinessGreetingDTO(enabled: true, shortcutID: s.int(forKey: "shortcut_id"),
                                   audience: BusinessAudience(recipients: s.dictionary(forKey: "recipients")),
                                   inactivityDays: s.int(forKey: "inactivity_days") ?? 7)
    }

    func tdObject() throws -> [String: Any] {
        guard let shortcutID, [7, 14, 21, 28].contains(inactivityDays), audience != .custom else { throw TelegramEngine.EngineError.invalidInput }
        return ["@type": "businessGreetingMessageSettings", "shortcut_id": shortcutID,
                "recipients": audience.recipients, "inactivity_days": inactivityDays]
    }
}

struct BusinessIntervalDTO: Codable, Sendable {
    /// Minutes from Monday 00:00, 0…10080.
    var startMinute: Int
    var endMinute: Int
}

struct BusinessHoursDTO: Codable, Sendable {
    var enabled: Bool
    var timeZone: String
    var intervals: [BusinessIntervalDTO]

    static func from(_ hours: [String: Any]?) -> BusinessHoursDTO {
        guard let h = hours else { return BusinessHoursDTO(enabled: false, timeZone: TimeZone.current.identifier, intervals: []) }
        let intervals = (h.array(forKey: "opening_hours") ?? []).compactMap { $0 as? [String: Any] }.compactMap { item -> BusinessIntervalDTO? in
            guard let start = item.int(forKey: "start_minute"), let end = item.int(forKey: "end_minute") else { return nil }
            return BusinessIntervalDTO(startMinute: start, endMinute: end)
        }
        return BusinessHoursDTO(enabled: true, timeZone: h.string(forKey: "time_zone_id") ?? TimeZone.current.identifier, intervals: intervals)
    }

    func tdObject() throws -> [String: Any] {
        let sorted = intervals.sorted { $0.startMinute < $1.startMinute }
        guard !sorted.isEmpty, sorted.count <= 28, TimeZone(identifier: timeZone) != nil else { throw TelegramEngine.EngineError.invalidInput }
        var previousEnd = 0
        for item in sorted {
            guard item.startMinute >= previousEnd, item.endMinute > item.startMinute, item.endMinute <= 8 * 24 * 60 else { throw TelegramEngine.EngineError.invalidInput }
            previousEnd = item.endMinute
        }
        return ["@type": "businessOpeningHours", "time_zone_id": timeZone,
                "opening_hours": sorted.map { ["@type": "businessOpeningHoursInterval", "start_minute": $0.startMinute, "end_minute": $0.endMinute] as [String: Any] }]
    }
}

struct BusinessStateDTO: Codable, Sendable {
    let isPremium: Bool
    let shortcuts: [QuickReplyDTO]
    let away: BusinessAwayDTO
    let greeting: BusinessGreetingDTO
    let openingHours: BusinessHoursDTO
}

struct QuickReplyInput: Decodable, Sendable {
    let name: String
    let text: String
}

extension BusinessStateDTO: ResponseCodable {}
