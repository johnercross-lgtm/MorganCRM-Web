import Foundation

/// A CRM folder. Mirrors native `Project`: a tree node with an optional
/// parent, its own colour, and the shortlist of statuses it works with.
struct CRMFolderRecord: Sendable, Equatable {
    var id: String
    var title: String
    var color: String
    var sortOrder: Int
    var parentID: String?
    var isArchived: Bool
    var isFocusPinned: Bool
    var focusPinnedAt: Date?
    /// Statuses this folder works with, by `CRMStatusRecord.id`. Empty means
    /// "offer every status", exactly as native `Project.statusIDs == nil` does.
    var statusIDs: [String]
}

/// A CRM status. `role` is what the app branches on; `title` is user text and
/// may be renamed freely without changing behaviour.
struct CRMStatusRecord: Sendable, Equatable {
    var id: String
    var title: String
    var color: String
    var sortOrder: Int
    var role: String
    /// Seeded statuses stay renameable but are protected from deletion.
    var isSystem: Bool
    /// Hidden statuses disappear from pickers but keep their chats intact.
    var isHidden: Bool
}

/// Метка — a keyword/topic marker. Native `Tag`.
struct CRMTagRecord: Sendable, Equatable {
    var id: String
    var title: String
    var color: String
    var sortOrder: Int
}

/// Ярлык — a classification of the client. Native `CRMLabel`.
/// Deliberately a different entity from a tag and from a folder.
struct CRMLabelRecord: Sendable, Equatable {
    var id: String
    var title: String
    var color: String
    var sortOrder: Int
}

struct CRMTaskRecord: Sendable, Equatable {
    var id: String
    var title: String
    var dueDate: Date?
    var isCompleted: Bool
    var telegramChatID: Int64?
    var sortOrder: Int
    /// The time of day in `dueDate` is meaningful (a deadline at 15:00),
    /// not the noon placeholder of a date-only task.
    var hasExplicitTime: Bool = false
    var note: String = ""
    var priority: CRMTaskPriority = .none
    var createdAt: Date?
    var completedAt: Date?
}

enum CRMTaskPriority: String, Codable, Sendable, CaseIterable {
    case none, low, medium, high
}

/// A free-standing workday note shown in Focus. It is separate from a client
/// note, so writing down a plan never creates or alters a Telegram chat.
struct CRMFocusWorkspaceNote: Sendable, Equatable {
    var id: String
    var title: String
    var text: String
    var createdAt: Date
    var updatedAt: Date
}

/// A bookmark pinned to the Focus sidebar: a working link that has nothing to
/// do with one client (a dashboard, a shared drive, a tracker).
struct CRMFocusLink: Sendable, Equatable {
    var id: String
    var title: String
    var url: String
    var sortOrder: Int
}

/// The colours a status, tag, label or folder may carry. Same set as native
/// `CRMColor`, so a value copied from the native store still means something.
enum CRMColorToken: String, CaseIterable, Sendable {
    case gray, red, orange, yellow, green, teal, blue, indigo, purple, pink

    static func named(_ raw: String?) -> CRMColorToken {
        raw.flatMap(CRMColorToken.init(rawValue:)) ?? .gray
    }
}

/// What a status means to the app, independent of its title. Native `CRMStatusRole`.
enum CRMStatusRoleToken: String, CaseIterable, Sendable {
    case none
    case needsAction
    case inProgress
    case waiting
    case done
    case archived
    case custom
}

/// The built-in status catalogue, identical to native `CRMStatusDefinition.all`.
enum CRMStatusSeed {
    static let all: [CRMStatusRecord] = [
        CRMStatusRecord(id: "none", title: "Без статуса", color: "gray", sortOrder: 0, role: "none", isSystem: true, isHidden: false),
        CRMStatusRecord(id: "needs-action", title: "Требует действия", color: "orange", sortOrder: 1, role: "needsAction", isSystem: true, isHidden: false),
        CRMStatusRecord(id: "in-progress", title: "В работе", color: "teal", sortOrder: 2, role: "inProgress", isSystem: true, isHidden: false),
        CRMStatusRecord(id: "waiting-client", title: "Жду клиента", color: "blue", sortOrder: 3, role: "waiting", isSystem: true, isHidden: false),
        CRMStatusRecord(id: "waiting-team", title: "Жду команду", color: "purple", sortOrder: 4, role: "waiting", isSystem: true, isHidden: false),
        CRMStatusRecord(id: "planned", title: "Запланировано", color: "indigo", sortOrder: 5, role: "custom", isSystem: true, isHidden: false),
        CRMStatusRecord(id: "done", title: "Выполнено", color: "green", sortOrder: 6, role: "done", isSystem: true, isHidden: false),
        CRMStatusRecord(id: "archived", title: "Архив", color: "gray", sortOrder: 7, role: "archived", isSystem: true, isHidden: false)
    ]

    static let needsAction = "needs-action"
    static let none = "none"
}

/// Priorities, same raw values and ranking as native `CRMPriority`.
enum CRMPriorityToken: String, CaseIterable, Sendable {
    case none, low, normal, high, critical

    var rank: Int {
        switch self {
        case .none: 0
        case .low: 1
        case .normal: 2
        case .high: 3
        case .critical: 4
        }
    }
}
