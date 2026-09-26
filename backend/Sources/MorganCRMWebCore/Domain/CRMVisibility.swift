import Foundation

/// Whether a Telegram chat takes part in MorganCRM.
///
/// This is purely local bookkeeping: excluding a chat never archives, deletes
/// or otherwise touches anything on the Telegram side.
enum CRMVisibility: String, CaseIterable, Sendable {
    /// Imported but not triaged yet.
    case undecided
    /// Part of the CRM workflow.
    case included
    /// Hidden from every working view, kept only in «Исключённые».
    case excluded

    var title: String {
        switch self {
        case .undecided: "Не разобран"
        case .included: "В CRM"
        case .excluded: "Исключён"
        }
    }
}

/// What kind of Telegram chat this is. Stored alongside the chat so bulk
/// actions work even while Telegram is offline.
enum TelegramChatKind: String, CaseIterable, Sendable {
    case privateChat
    case bot
    case basicGroup
    case supergroup
    case channel
    /// Telegram's own service notifications.
    case service
    case unknown

    /// The triage state a freshly imported chat of this kind starts in.
    ///
    /// Private chats are deliberately left undecided: a client is very often
    /// an ordinary private chat, so they must never be auto-excluded.
    var defaultVisibility: CRMVisibility {
        switch self {
        case .channel, .service, .bot: .excluded
        case .privateChat, .basicGroup, .supergroup, .unknown: .undecided
        }
    }

    var title: String {
        switch self {
        case .privateChat: "Личный чат"
        case .bot: "Бот"
        case .basicGroup: "Группа"
        case .supergroup: "Супергруппа"
        case .channel: "Канал"
        case .service: "Служебный"
        case .unknown: "Неизвестно"
        }
    }
}

/// Why a chat has the visibility it has.
///
/// The order matters: a manual decision outranks the MyChatBot title rule,
/// which in turn outranks the default classification by Telegram chat kind.
enum CRMVisibilitySource: String, CaseIterable, Sendable {
    /// Derived from the Telegram chat kind on import.
    case `default`
    /// Applied by the MyChatBot title rule.
    case automatic
    /// Chosen by the user; never overridden by automation.
    case manual

    var outranksAutomation: Bool { self == .manual }
}
