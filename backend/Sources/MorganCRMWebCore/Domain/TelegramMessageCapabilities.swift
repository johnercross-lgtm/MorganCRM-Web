import Foundation

/// What Telegram says may be done with one message, as reported by TDLib on
/// the message object itself. Same three flags native `MorganCRM` reads.
///
/// Never inferred from `isOutgoing`: whether a message can be edited or
/// revoked depends on the chat, the clock and the user's rights, and only
/// TDLib knows all three.
struct TelegramMessageCapabilities: Equatable, Hashable, Sendable {
    var canBeEdited: Bool
    var canBeDeletedOnlyForSelf: Bool
    var canBeDeletedForAllUsers: Bool

    var canDelete: Bool { canBeDeletedOnlyForSelf || canBeDeletedForAllUsers }

    static func from(_ object: [String: Any]) -> TelegramMessageCapabilities {
        TelegramMessageCapabilities(
            canBeEdited: object.bool(forKey: "can_be_edited") == true,
            canBeDeletedOnlyForSelf: object.bool(forKey: "can_be_deleted_only_for_self") == true,
            canBeDeletedForAllUsers: object.bool(forKey: "can_be_deleted_for_all_users") == true
        )
    }
}
