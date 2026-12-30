import Foundation

/// One chat as MorganCRM knows it: the Telegram transport fields mirrored from
/// TDLib plus everything the user owns. Value-only, so every projection over it
/// can be checked without a database or a Telegram connection.
struct CRMChatRecord: Sendable, Equatable {
    var telegramID: Int64
    var title: String
    var username: String?
    var preview: String
    var lastMessageAt: Date?
    var unreadCount: Int
    var kind: String
    var visibility: String
    var visibilitySource: String
    var statusID: String
    var projectID: String?
    var projectTitle: String?
    var additionalProjectIDs: [String]
    var priority: String
    var isArchived: Bool
    var noteText: String
    var nextAction: String
    var nextActionDueAt: Date?
    var tariffName: String?
    var tariffPrice: String?
    var tariffPeriod: String?
    var mcp: String?
    /// Name of the project folder in ~/AI_Workspace/Agents that belongs to this client.
    var agentProject: String?
    var tagIDs: [String]
    var labelIDs: [String]
    var tagNames: [String]
    var labelNames: [String]
    var isFocusPinned: Bool
    var focusPinnedAt: Date?
    var isNoteFocusPinned: Bool
    var noteFocusPinnedAt: Date?
    var noteUpdatedAt: Date?
    var detectedProjectName: String?
    /// A basic group that became this supergroup: its CRM work moved here.
    var migratedFrom: String? = nil

    /// Every folder this chat is filed in — the primary one first.
    var folderIDs: [String] {
        guard let projectID else { return additionalProjectIDs }
        return [projectID] + additionalProjectIDs.filter { $0 != projectID }
    }

    var trimmedNote: String { noteText.trimmingCharacters(in: .whitespacesAndNewlines) }

    var isIncluded: Bool { visibility == CRMVisibility.included.rawValue }

    /// A note worth showing in Focus: pinned by the user and not empty.
    var hasFocusPinnedNote: Bool { isNoteFocusPinned && trimmedNote.isEmpty == false }

    var priorityToken: CRMPriorityToken { CRMPriorityToken(rawValue: priority) ?? .none }
}
