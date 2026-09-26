import Foundation

/// The slice of a Telegram user MorganCRM actually shows: a display name and a
/// public username. No photos, no media — text only.
struct TelegramUserInfo: Equatable, Sendable {
    let id: Int64
    var firstName: String
    var lastName: String
    /// Public username without the leading `@`. `nil` when the user has none.
    var username: String?
    var isBot: Bool

    var displayName: String {
        let first = firstName.trimmingCharacters(in: .whitespacesAndNewlines)
        let last = lastName.trimmingCharacters(in: .whitespacesAndNewlines)
        let name = [first, last].filter { $0.isEmpty == false }.joined(separator: " ")
        if name.isEmpty == false { return name }
        if let username, username.isEmpty == false {
            return username.hasPrefix("@") ? username : "@\(username)"
        }
        return TelegramSenderLabelResolver.unknownSender
    }

    static func fromUserObject(_ object: [String: Any]) -> TelegramUserInfo? {
        guard let id = object.int64(forKey: "id") else { return nil }
        // TDLib moved usernames into a `usernames` object; older shapes keep a
        // plain `username` string.
        let username = object.dictionary(forKey: "usernames")?.string(forKey: "editable_username")
            ?? object.string(forKey: "username")
        return TelegramUserInfo(
            id: id,
            firstName: object.string(forKey: "first_name") ?? "",
            lastName: object.string(forKey: "last_name") ?? "",
            username: (username?.isEmpty == false) ? username : nil,
            isBot: object.dictionary(forKey: "type")?.string(forKey: "@type") == "userTypeBot"
        )
    }
}
