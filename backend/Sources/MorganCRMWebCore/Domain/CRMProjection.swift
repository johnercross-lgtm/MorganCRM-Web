import Foundation

/// A stable list destination, the web spelling of native `ChatListKey`.
///
/// Parsed from one opaque string so the browser never has to know how the
/// server stores a lane, and so an unknown lane degrades to «все рабочие»
/// rather than to an empty screen.
enum CRMLane: Equatable, Sendable {
    case allChats
    case folder(String)
    case status(String)
    case tag(String)
    case label(String)
    case waiting
    case archive
    case crm
    case unsorted
    case excluded

    static func parse(_ raw: String?) -> CRMLane {
        guard let raw, raw.isEmpty == false else { return .allChats }
        if let separator = raw.firstIndex(of: ":") {
            let value = String(raw[raw.index(after: separator)...])
            guard value.isEmpty == false else { return .allChats }
            switch raw[raw.startIndex..<separator] {
            case "folder": return .folder(value)
            case "status": return .status(value)
            case "tag": return .tag(value)
            case "label": return .label(value)
            default: return .allChats
            }
        }
        switch raw {
        case "waiting": return .waiting
        case "archive": return .archive
        case "crm": return .crm
        case "unsorted": return .unsorted
        case "excluded": return .excluded
        default: return .allChats
        }
    }
}

/// Counts the sidebar draws, in one pass over the chats rather than one pass
/// per row. Mirrors native `SidebarCountsProjection`.
struct CRMSidebarCounts: Sendable, Equatable {
    var totalUnread = 0
    var workingChats = 0
    var undecided = 0
    var excluded = 0
    var waiting = 0
    var archived = 0
    var focusPinned = 0
    var unreadByFolder: [String: Int] = [:]
    var chatsByFolder: [String: Int] = [:]
    var chatsByStatus: [String: Int] = [:]
    var chatsByTag: [String: Int] = [:]
    var chatsByLabel: [String: Int] = [:]
}

enum CRMProjection {

    /// Membership for one destination. Same precedence as native
    /// `ChatListProjection.build`: only included, unarchived chats make up the
    /// working views; triage lanes look at the whole imported set.
    static func chats(
        in lane: CRMLane,
        from chats: [CRMChatRecord],
        statusRoles: [String: String]
    ) -> [CRMChatRecord] {
        let included = chats.filter(\.isIncluded)
        let active = included.filter { $0.isArchived == false }

        switch lane {
        case .allChats: return active
        case let .folder(id): return active.filter { $0.folderIDs.contains(id) }
        case let .status(id): return active.filter { $0.statusID == id }
        case let .tag(id): return active.filter { $0.tagIDs.contains(id) }
        case let .label(id): return active.filter { $0.labelIDs.contains(id) }
        case .waiting:
            return active.filter { statusRoles[$0.statusID] == CRMStatusRoleToken.waiting.rawValue }
        case .archive:
            return included.filter {
                $0.isArchived
                    || statusRoles[$0.statusID] == CRMStatusRoleToken.done.rawValue
                    || statusRoles[$0.statusID] == CRMStatusRoleToken.archived.rawValue
            }
        case .crm: return included
        case .unsorted: return chats.filter { $0.visibility == CRMVisibility.undecided.rawValue }
        case .excluded: return chats.filter { $0.visibility == CRMVisibility.excluded.rawValue }
        }
    }

    /// Search over the three things a conversation is actually looked up by.
    /// An empty query matches everything rather than nothing, as native does.
    static func search(_ query: String?, in chats: [CRMChatRecord]) -> [CRMChatRecord] {
        let needle = (query ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard needle.isEmpty == false else { return chats }
        return chats.filter {
            $0.title.lowercased().contains(needle)
                || ($0.username ?? "").lowercased().contains(needle)
                || $0.preview.lowercased().contains(needle)
        }
    }

    /// Unread per folder, counting everything filed under it — subfolders
    /// included, each chat counted once, and a folder tree that refers to
    /// itself cannot spin this. Mirrors native `CRMCatalog.unreadByFolder`.
    static func counts(chats: [CRMChatRecord], folders: [CRMFolderRecord], statusRoles: [String: String]) -> CRMSidebarCounts {
        var counts = CRMSidebarCounts()
        let parentByID = Dictionary(folders.map { ($0.id, $0.parentID) }, uniquingKeysWith: { first, _ in first })

        for chat in chats {
            switch chat.visibility {
            case CRMVisibility.undecided.rawValue: counts.undecided += 1
            case CRMVisibility.excluded.rawValue: counts.excluded += 1
            default: break
            }
            guard chat.isIncluded else { continue }
            if chat.isFocusPinned { counts.focusPinned += 1 }

            let role = statusRoles[chat.statusID]
            if chat.isArchived || role == CRMStatusRoleToken.done.rawValue || role == CRMStatusRoleToken.archived.rawValue {
                counts.archived += 1
            }
            guard chat.isArchived == false else { continue }

            counts.workingChats += 1
            counts.totalUnread += chat.unreadCount
            if role == CRMStatusRoleToken.waiting.rawValue { counts.waiting += 1 }
            counts.chatsByStatus[chat.statusID, default: 0] += 1
            for id in Set(chat.tagIDs) { counts.chatsByTag[id, default: 0] += 1 }
            for id in Set(chat.labelIDs) { counts.chatsByLabel[id, default: 0] += 1 }

            var reached: Set<String> = []
            for start in Set(chat.folderIDs) {
                var cursor: String? = start
                var depth = 0
                while let id = cursor, depth < 64, reached.insert(id).inserted {
                    cursor = parentByID[id] ?? nil
                    depth += 1
                }
            }
            for id in reached {
                counts.chatsByFolder[id, default: 0] += 1
                if chat.unreadCount > 0 { counts.unreadByFolder[id, default: 0] += chat.unreadCount }
            }
        }
        return counts
    }

    /// Refuses a move that would make a folder its own ancestor.
    /// Mirrors native `CRMCatalog.isDescendant`.
    static func isDescendant(_ candidateID: String, of ancestorID: String, in folders: [CRMFolderRecord]) -> Bool {
        var cursor: String? = candidateID
        var depth = 0
        while let id = cursor, let current = folders.first(where: { $0.id == id }), depth < 64 {
            if current.parentID == ancestorID { return true }
            cursor = current.parentID
            depth += 1
        }
        return false
    }

    /// The statuses a folder works with, in catalogue order. A folder with no
    /// shortlist offers every visible status. Native `CRMCatalog.statuses(forFolder:)`.
    static func statuses(forFolder folder: CRMFolderRecord?, in statuses: [CRMStatusRecord]) -> [CRMStatusRecord] {
        let visible = statuses.filter { $0.isHidden == false }.sorted { $0.sortOrder < $1.sortOrder }
        guard let folder, folder.statusIDs.isEmpty == false else { return visible }
        let wanted = Set(folder.statusIDs)
        return visible.filter { wanted.contains($0.id) }
    }
}

// MARK: - Focus

/// Why a chat is asking for attention. Same kinds and ranking as native
/// `FocusAttentionEntry.Kind`.
enum CRMAttentionKind: String, Sendable, CaseIterable {
    case overdueNextAction
    case nextActionToday
    case overdueTask
    case taskToday
    case critical
    case high

    var rank: Int {
        switch self {
        case .overdueNextAction, .overdueTask: 0
        case .critical: 1
        case .nextActionToday, .taskToday: 2
        case .high: 3
        }
    }

    var title: String {
        switch self {
        case .overdueNextAction: "Next Action просрочен"
        case .nextActionToday: "Next Action сегодня"
        case .overdueTask: "Задача просрочена"
        case .taskToday: "Задача сегодня"
        case .critical: "Критический"
        case .high: "Высокий"
        }
    }
}

struct CRMAttentionEntry: Sendable, Equatable {
    var id: String
    var chatID: Int64?
    var title: String
    var detail: String?
    var kinds: [CRMAttentionKind]

    var rank: Int { kinds.map(\.rank).min() ?? Int.max }
}

struct CRMFocusPin: Sendable, Equatable {
    enum Kind: String, Sendable { case chat, folder }
    var id: String
    var kind: Kind
    var objectID: String
    var title: String
    var pinnedAt: Date?
}

struct CRMFocusNote: Sendable, Equatable {
    var chatID: Int64
    var chatTitle: String
    var text: String
    var updatedAt: Date?
    var pinnedAt: Date?
}

/// One Focus render, built from the CRM values only. No EventKit, no Telegram
/// scheduled queue — both are named as gaps rather than faked.
struct CRMFocusSnapshot: Sendable {
    var todayChats: [CRMChatRecord] = []
    var attention: [CRMAttentionEntry] = []
    var pins: [CRMFocusPin] = []
    var notes: [CRMFocusNote] = []
    var todayTasks: [CRMTaskRecord] = []
    var openTasks: [CRMTaskRecord] = []
    var unreadCount = 0
    var workingChats = 0
}

enum CRMFocusPlanner {
    static func dayRange(containing date: Date, calendar: Calendar = .current) -> (start: Date, end: Date) {
        let start = calendar.startOfDay(for: date)
        return (start, calendar.date(byAdding: .day, value: 1, to: start) ?? start.addingTimeInterval(86_400))
    }

    static func build(
        chats: [CRMChatRecord],
        folders: [CRMFolderRecord],
        tasks: [CRMTaskRecord],
        now: Date = .now,
        calendar: Calendar = .current
    ) -> CRMFocusSnapshot {
        let today = dayRange(containing: now, calendar: calendar)
        func isToday(_ date: Date) -> Bool { date >= today.start && date < today.end }

        var snapshot = CRMFocusSnapshot()
        var kindsByChat: [Int64: Set<CRMAttentionKind>] = [:]
        var includedByID: [Int64: CRMChatRecord] = [:]

        for chat in chats {
            if chat.isFocusPinned {
                snapshot.pins.append(CRMFocusPin(
                    id: "chat-\(chat.telegramID)", kind: .chat, objectID: String(chat.telegramID),
                    title: chat.title, pinnedAt: chat.focusPinnedAt
                ))
            }
            guard chat.isIncluded, chat.isArchived == false else { continue }
            includedByID[chat.telegramID] = chat
            snapshot.workingChats += 1
            snapshot.unreadCount += chat.unreadCount

            if let date = chat.lastMessageAt, isToday(date) { snapshot.todayChats.append(chat) }
            if chat.hasFocusPinnedNote {
                snapshot.notes.append(CRMFocusNote(
                    chatID: chat.telegramID, chatTitle: chat.title, text: chat.trimmedNote,
                    updatedAt: chat.noteUpdatedAt, pinnedAt: chat.noteFocusPinnedAt
                ))
            }

            var kinds: Set<CRMAttentionKind> = []
            if let due = chat.nextActionDueAt {
                if due < today.start { kinds.insert(.overdueNextAction) }
                else if isToday(due) { kinds.insert(.nextActionToday) }
            }
            if chat.priorityToken == .critical { kinds.insert(.critical) }
            if chat.priorityToken == .high { kinds.insert(.high) }
            if kinds.isEmpty == false { kindsByChat[chat.telegramID] = kinds }
        }

        for folder in folders where folder.isFocusPinned && folder.isArchived == false {
            snapshot.pins.append(CRMFocusPin(
                id: "folder-\(folder.id)", kind: .folder, objectID: folder.id,
                title: folder.title, pinnedAt: folder.focusPinnedAt
            ))
        }

        var standalone: [CRMTaskRecord] = []
        for task in tasks where task.isCompleted == false {
            snapshot.openTasks.append(task)
            guard let due = task.dueDate else { continue }
            if isToday(due) { snapshot.todayTasks.append(task) }
            guard due < today.end else { continue }
            let kind: CRMAttentionKind = due < today.start ? .overdueTask : .taskToday
            if let chatID = task.telegramChatID, includedByID[chatID] != nil {
                kindsByChat[chatID, default: []].insert(kind)
            } else {
                standalone.append(task)
            }
        }

        snapshot.attention = kindsByChat.compactMap { id, kinds in
            guard let chat = includedByID[id] else { return nil }
            return CRMAttentionEntry(
                id: "chat-\(id)", chatID: id, title: chat.title,
                detail: chat.nextAction.isEmpty ? nil : chat.nextAction,
                kinds: kinds.sorted { $0.rank < $1.rank }
            )
        }
        snapshot.attention += standalone.map { task in
            let kind: CRMAttentionKind = (task.dueDate ?? .distantFuture) < today.start ? .overdueTask : .taskToday
            return CRMAttentionEntry(id: "task-\(task.id)", chatID: nil, title: task.title,
                                     detail: "Задача без чата", kinds: [kind])
        }
        snapshot.attention.sort {
            $0.rank == $1.rank ? $0.title.localizedStandardCompare($1.title) == .orderedAscending : $0.rank < $1.rank
        }
        snapshot.todayChats.sort { ($0.lastMessageAt ?? .distantPast) > ($1.lastMessageAt ?? .distantPast) }
        snapshot.pins.sort {
            let left = $0.pinnedAt ?? .distantPast
            let right = $1.pinnedAt ?? .distantPast
            return left == right ? $0.title.localizedStandardCompare($1.title) == .orderedAscending : left > right
        }
        snapshot.notes.sort {
            let left = $0.pinnedAt ?? .distantPast
            let right = $1.pinnedAt ?? .distantPast
            return left == right ? $0.chatTitle.localizedStandardCompare($1.chatTitle) == .orderedAscending : left > right
        }
        snapshot.todayTasks.sort { ($0.dueDate ?? .distantFuture) < ($1.dueDate ?? .distantFuture) }
        return snapshot
    }
}
