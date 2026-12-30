import CSQLite
import Foundation

/// One row, addressed by column name.
///
/// Column *indexes* used to be written out by hand at every call site, which
/// made adding a column a silent way to shift every field after it onto the
/// wrong value. The statement already knows its own column names, so the rows
/// carry them.
private struct SQLiteRow {
    enum Cell {
        case text(String)
        case integer(Int64)
        case real(Double)
        case null
    }
    let cells: [Cell]
    let columns: [String: Int]

    func cell(_ name: String) -> Cell? {
        guard let index = columns[name], index < cells.count else { return nil }
        return cells[index]
    }
}

/// The web CRM store. A separate SQLite database that never opens the native
/// SwiftData store; `telegram_chat_id` is the only thing the two share.
actor CRMRepository {
    private var database: OpaquePointer?

    init(databaseURL: URL) throws {
        try FileManager.default.createDirectory(
            at: databaseURL.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        guard sqlite3_open(databaseURL.path, &database) == SQLITE_OK, database != nil else {
            throw RepositoryError.openFailed
        }
        do {
            try FileManager.default.setAttributes(
                [.posixPermissions: NSNumber(value: 0o600)],
                ofItemAtPath: databaseURL.path
            )
        } catch {
            sqlite3_close(database)
            database = nil
            throw error
        }
        sqlite3_busy_timeout(database, 5_000)
    }

    func initialize() throws {
        try execute("PRAGMA journal_mode=WAL")
        try execute("PRAGMA foreign_keys=ON")
        try migrate()
        try seedReferenceData()
    }

    deinit {
        if let database { sqlite3_close(database) }
    }

    // MARK: - Чаты

    func allChats() throws -> [CRMChatRecord] {
        let tagTitles = try titles(table: "crm_tags")
        let labelTitles = try titles(table: "crm_labels")
        return try query("""
            SELECT c.*, (SELECT title FROM crm_folders WHERE id = c.project_id) AS project_title
            FROM crm_chats c ORDER BY COALESCE(c.last_message_at, 0) DESC
            """).map { makeChatRecord($0, tagTitles: tagTitles, labelTitles: labelTitles) }
    }

    func chat(telegramID: Int64) throws -> CRMChatRecord? {
        let tagTitles = try titles(table: "crm_tags")
        let labelTitles = try titles(table: "crm_labels")
        return try query("""
            SELECT c.*, (SELECT title FROM crm_folders WHERE id = c.project_id) AS project_title
            FROM crm_chats c WHERE c.telegram_id = ?
            """, values: [.text(String(telegramID))])
            .first.map { makeChatRecord($0, tagTitles: tagTitles, labelTitles: labelTitles) }
    }

    /// Mirrors Telegram state onto a CRM record. Telegram owns only the
    /// transport fields; status, folders, tags, notes and triage decisions are
    /// never written here, so a Telegram update can never destroy CRM work.
    @discardableResult
    func syncTelegramChat(_ chat: TelegramChat) throws -> CRMChatRecord {
        let existing = try self.chat(telegramID: chat.id)
        if existing == nil {
            let detectedProject = MyChatBotRule.projectName(fromTitle: chat.title)
            let visibility: CRMVisibility = detectedProject == nil ? chat.kind.defaultVisibility : .included
            let source: CRMVisibilitySource = detectedProject == nil ? .default : .automatic
            try execute("""
                INSERT INTO crm_chats (
                    telegram_id, title, username, preview, last_message_at, unread_count, kind,
                    visibility, visibility_source, status_id, priority, note_text, next_action,
                    tag_ids, label_ids, is_focus_pinned, is_note_focus_pinned, detected_project_name
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'needs-action', 'none', '', '', '[]', '[]', 0, 0, ?)
                """, values: [
                    .text(String(chat.id)), .text(chat.title), .text(chat.username), .text(chat.lastMessagePreview),
                    .real(chat.lastMessageAt?.timeIntervalSince1970), .integer(Int64(chat.unreadCount)),
                    .text(chat.kind.rawValue), .text(visibility.rawValue), .text(source.rawValue), .text(detectedProject)
                ])
        } else {
            try execute("""
                UPDATE crm_chats SET title = ?, username = COALESCE(?, username),
                    preview = CASE WHEN ? = '' THEN preview ELSE ? END,
                    last_message_at = COALESCE(?, last_message_at), unread_count = ?, kind = ?
                WHERE telegram_id = ?
                """, values: [
                    .text(chat.title), .text(chat.username), .text(chat.lastMessagePreview), .text(chat.lastMessagePreview),
                    .real(chat.lastMessageAt?.timeIntervalSince1970), .integer(Int64(chat.unreadCount)),
                    .text(chat.kind.rawValue), .text(String(chat.id))
                ])
            // The native title rule stays authoritative until the user makes a
            // manual triage choice, which then outranks it permanently.
            if let projectName = MyChatBotRule.projectName(fromTitle: chat.title),
               existing?.visibilitySource != CRMVisibilitySource.manual.rawValue {
                try execute("""
                    UPDATE crm_chats SET visibility = 'included', visibility_source = 'automatic',
                        detected_project_name = ? WHERE telegram_id = ?
                    """, values: [.text(projectName), .text(String(chat.id))])
            }
        }
        guard let record = try self.chat(telegramID: chat.id) else { throw RepositoryError.recordMissing }
        return record
    }

    /// A chat that does not come from Telegram (WhatsApp): one row per chat, keyed by a number
    /// in a range Telegram never uses. New ones join the working list with no status, or
    /// «требует действия» when something waits unread. Everything the user sets stays.
    @discardableResult
    func upsertExternalChat(
        id: Int64, title: String, preview: String, lastMessageAt: Date?, unreadCount: Int, kind: String
    ) throws -> (record: CRMChatRecord, changed: Bool) {
        let existing = try self.chat(telegramID: id)
        if existing == nil {
            try execute("""
                INSERT INTO crm_chats (
                    telegram_id, title, preview, last_message_at, unread_count, kind,
                    visibility, visibility_source, status_id, priority, note_text, next_action,
                    tag_ids, label_ids, is_focus_pinned, is_note_focus_pinned
                ) VALUES (?, ?, ?, ?, ?, ?, 'included', 'automatic', ?, 'none', '', '', '[]', '[]', 0, 0)
                """, values: [
                    .text(String(id)), .text(title), .text(preview), .real(lastMessageAt?.timeIntervalSince1970),
                    .integer(Int64(unreadCount)), .text(kind), .text(unreadCount > 0 ? CRMStatusSeed.needsAction : CRMStatusSeed.none)
                ])
        } else {
            try execute("""
                UPDATE crm_chats SET title = ?, preview = CASE WHEN ? = '' THEN preview ELSE ? END,
                    last_message_at = COALESCE(?, last_message_at), unread_count = ?, kind = ?
                WHERE telegram_id = ?
                """, values: [
                    .text(title), .text(preview), .text(preview), .real(lastMessageAt?.timeIntervalSince1970),
                    .integer(Int64(unreadCount)), .text(kind), .text(String(id))
                ])
        }
        guard let record = try self.chat(telegramID: id) else { throw RepositoryError.recordMissing }
        let changed = existing == nil || existing?.title != record.title || existing?.preview != record.preview
            || existing?.lastMessageAt != record.lastMessageAt || existing?.unreadCount != record.unreadCount
        return (record, changed)
    }

    /// A project folder was renamed: every client that pointed at the old name follows it.
    func renameAgentProject(from: String, to: String) throws {
        try execute("UPDATE crm_chats SET agent_project = ? WHERE agent_project = ?", values: [.text(to), .text(from)])
    }

    /// A basic group became a supergroup (a new chat id). The CRM work done on
    /// the old chat — status, folders, notes, tags, links, tasks — moves to the
    /// new one, and the old one goes to the archive. Skipped when the new chat
    /// has already been worked on, so nothing is ever overwritten. Returns
    /// whether anything moved.
    @discardableResult
    func migrateChat(from oldID: Int64, to newID: Int64) throws -> Bool {
        guard let old = try chat(telegramID: oldID), let new = try chat(telegramID: newID) else { return false }
        if new.migratedFrom == String(oldID) { return false }
        let untouched = new.statusID == "needs-action" && new.projectID == nil && new.noteText.isEmpty
            && new.tagIDs.isEmpty && new.labelIDs.isEmpty && new.agentProject == nil
        let from = SQLValue.text(String(oldID)), to = SQLValue.text(String(newID))
        if untouched {
            try execute("""
                UPDATE crm_chats SET
                    visibility = o.visibility, visibility_source = o.visibility_source, status_id = o.status_id,
                    project_id = o.project_id, additional_project_ids = o.additional_project_ids, priority = o.priority,
                    note_text = o.note_text, next_action = o.next_action, next_action_due_at = o.next_action_due_at,
                    tariff_name = o.tariff_name, tariff_price = o.tariff_price, tariff_period = o.tariff_period,
                    tag_ids = o.tag_ids, label_ids = o.label_ids, mcp = o.mcp, agent_project = o.agent_project,
                    is_focus_pinned = o.is_focus_pinned, focus_pinned_at = o.focus_pinned_at,
                    is_note_focus_pinned = o.is_note_focus_pinned, note_focus_pinned_at = o.note_focus_pinned_at,
                    note_updated_at = o.note_updated_at, detected_project_name = o.detected_project_name
                FROM (SELECT * FROM crm_chats WHERE telegram_id = ?) AS o
                WHERE crm_chats.telegram_id = ?
                """, values: [from, to])
            try execute("UPDATE crm_useful_links SET telegram_chat_id = ? WHERE telegram_chat_id = ?", values: [to, from])
            try execute("UPDATE crm_tasks SET telegram_chat_id = ? WHERE telegram_chat_id = ?", values: [to, from])
        }
        try execute("UPDATE crm_chats SET migrated_from = ? WHERE telegram_id = ?", values: [from, to])
        if !old.isArchived { try execute("UPDATE crm_chats SET is_archived = 1 WHERE telegram_id = ?", values: [from]) }
        return untouched
    }

    func updateChat(telegramID: Int64, input: CRMUpdateInput) throws -> CRMChatRecord {
        guard try chat(telegramID: telegramID) != nil else { throw RepositoryError.recordMissing }
        let key = SQLValue.text(String(telegramID))

        if let statusID = input.statusID {
            guard try optionExists(table: "crm_statuses", id: statusID) else { throw RepositoryError.invalidStatus }
            try execute("UPDATE crm_chats SET status_id = ? WHERE telegram_id = ?", values: [.text(statusID), key])
        }
        if let projectID = input.projectID {
            guard try optionExists(table: "crm_folders", id: projectID) else { throw RepositoryError.invalidFolder }
            // A folder is either the primary one or an extra one, never both.
            try execute("UPDATE crm_chats SET project_id = ? WHERE telegram_id = ?", values: [.text(projectID), key])
            let current = try chat(telegramID: telegramID)?.additionalProjectIDs ?? []
            try execute("UPDATE crm_chats SET additional_project_ids = ? WHERE telegram_id = ?",
                        values: [.text(try encode(current.filter { $0 != projectID })), key])
        } else if input.clearProject == true {
            try execute("UPDATE crm_chats SET project_id = NULL WHERE telegram_id = ?", values: [key])
        }
        if let additionalIDs = input.additionalProjectIDs {
            for id in additionalIDs where try optionExists(table: "crm_folders", id: id) == false {
                throw RepositoryError.invalidFolder
            }
            let primary = try chat(telegramID: telegramID)?.projectID
            let cleaned = orderedUnique(additionalIDs).filter { $0 != primary }
            try execute("UPDATE crm_chats SET additional_project_ids = ? WHERE telegram_id = ?",
                        values: [.text(try encode(cleaned)), key])
        }
        if let visibility = input.visibility {
            guard let value = CRMVisibility(rawValue: visibility) else { throw RepositoryError.invalidVisibility }
            try execute("UPDATE crm_chats SET visibility = ?, visibility_source = 'manual' WHERE telegram_id = ?",
                        values: [.text(value.rawValue), key])
        }
        if let priority = input.priority {
            guard CRMPriorityToken(rawValue: priority) != nil else { throw RepositoryError.invalidPriority }
            try execute("UPDATE crm_chats SET priority = ? WHERE telegram_id = ?", values: [.text(priority), key])
        }
        if let isArchived = input.isArchived {
            try execute("UPDATE crm_chats SET is_archived = ? WHERE telegram_id = ?",
                        values: [.integer(isArchived ? 1 : 0), key])
        }
        if let note = input.note {
            try execute("UPDATE crm_chats SET note_text = ?, note_updated_at = ? WHERE telegram_id = ?",
                        values: [.text(note), .real(Date().timeIntervalSince1970), key])
            // An emptied note has nothing left to show in Focus.
            if note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                try execute("UPDATE crm_chats SET is_note_focus_pinned = 0, note_focus_pinned_at = NULL WHERE telegram_id = ?",
                            values: [key])
            }
        }
        if let nextAction = input.nextAction {
            try execute("UPDATE crm_chats SET next_action = ? WHERE telegram_id = ?", values: [.text(nextAction), key])
        }
        if let value = input.tariffName {
            try execute("UPDATE crm_chats SET tariff_name = ? WHERE telegram_id = ?", values: [.text(value), key])
        }
        if let value = input.tariffPrice {
            try execute("UPDATE crm_chats SET tariff_price = ? WHERE telegram_id = ?", values: [.text(value), key])
        }
        if let value = input.tariffPeriod {
            try execute("UPDATE crm_chats SET tariff_period = ? WHERE telegram_id = ?", values: [.text(value), key])
        }
        if let value = input.mcp {
            try execute("UPDATE crm_chats SET mcp = ? WHERE telegram_id = ?", values: [.text(value), key])
        }
        if let value = input.agentProject {
            try execute("UPDATE crm_chats SET agent_project = ? WHERE telegram_id = ?", values: [.text(value), key])
        }
        if let dueDate = input.nextActionDueAt {
            try execute("UPDATE crm_chats SET next_action_due_at = ? WHERE telegram_id = ?",
                        values: [.real(dueDate.timeIntervalSince1970), key])
        } else if input.clearNextActionDueAt == true {
            try execute("UPDATE crm_chats SET next_action_due_at = NULL WHERE telegram_id = ?", values: [key])
        }
        if let isPinned = input.isFocusPinned {
            try execute("""
                UPDATE crm_chats SET is_focus_pinned = ?,
                    focus_pinned_at = CASE WHEN ? = 1 THEN ? ELSE NULL END WHERE telegram_id = ?
                """, values: [.integer(isPinned ? 1 : 0), .integer(isPinned ? 1 : 0),
                              .real(Date().timeIntervalSince1970), key])
        }
        if let isPinned = input.isNoteFocusPinned {
            try execute("""
                UPDATE crm_chats SET is_note_focus_pinned = ?,
                    note_focus_pinned_at = CASE WHEN ? = 1 THEN ? ELSE NULL END WHERE telegram_id = ?
                """, values: [.integer(isPinned ? 1 : 0), .integer(isPinned ? 1 : 0),
                              .real(Date().timeIntervalSince1970), key])
        }
        if let ids = input.tagIDs {
            for id in ids where try optionExists(table: "crm_tags", id: id) == false { throw RepositoryError.invalidTag }
            try execute("UPDATE crm_chats SET tag_ids = ? WHERE telegram_id = ?",
                        values: [.text(try encode(orderedUnique(ids))), key])
        } else if let names = input.tagNames {
            var ids: [String] = []
            for name in names where name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false {
                ids.append(try upsertVocabulary(table: "crm_tags", name: name, color: "blue"))
            }
            try execute("UPDATE crm_chats SET tag_ids = ? WHERE telegram_id = ?",
                        values: [.text(try encode(orderedUnique(ids))), key])
        }
        if let ids = input.labelIDs {
            for id in ids where try optionExists(table: "crm_labels", id: id) == false { throw RepositoryError.invalidLabel }
            try execute("UPDATE crm_chats SET label_ids = ? WHERE telegram_id = ?",
                        values: [.text(try encode(orderedUnique(ids))), key])
        } else if let names = input.labelNames {
            var ids: [String] = []
            for name in names where name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false {
                ids.append(try upsertVocabulary(table: "crm_labels", name: name, color: "purple"))
            }
            try execute("UPDATE crm_chats SET label_ids = ? WHERE telegram_id = ?",
                        values: [.text(try encode(orderedUnique(ids))), key])
        }
        guard let updated = try chat(telegramID: telegramID) else { throw RepositoryError.recordMissing }
        return updated
    }

    /// A triage decision the user made. Always `manual`, which permanently
    /// outranks the MyChatBot title rule: a chat removed from CRM never comes
    /// back on its own. Excluding touches nothing on the Telegram side.
    func setVisibility(_ visibility: String, telegramIDs: [Int64]) throws -> [CRMChatRecord] {
        guard let value = CRMVisibility(rawValue: visibility) else { throw RepositoryError.invalidVisibility }
        for id in telegramIDs {
            try execute("UPDATE crm_chats SET visibility = ?, visibility_source = 'manual' WHERE telegram_id = ?",
                        values: [.text(value.rawValue), .text(String(id))])
        }
        return try telegramIDs.compactMap { try chat(telegramID: $0) }
    }

    // MARK: - Папки

    func folders() throws -> [CRMFolderRecord] {
        try query("SELECT * FROM crm_folders ORDER BY sort_order, title").map(makeFolder)
    }

    func folder(id: String) throws -> CRMFolderRecord? {
        try query("SELECT * FROM crm_folders WHERE id = ?", values: [.text(id)]).first.map(makeFolder)
    }

    @discardableResult
    func createFolder(title: String, parentID: String?, color: String?) throws -> CRMFolderRecord {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard name.isEmpty == false else { throw RepositoryError.emptyName }
        if let parentID, try optionExists(table: "crm_folders", id: parentID) == false {
            throw RepositoryError.invalidFolder
        }
        let siblings = try folders().filter { $0.parentID == parentID }
        let id = UUID().uuidString.lowercased()
        try execute("""
            INSERT INTO crm_folders(id, title, color, sort_order, parent_id, is_archived, is_focus_pinned, created_at)
            VALUES (?, ?, ?, ?, ?, 0, 0, ?)
            """, values: [
                .text(id), .text(name), .text(CRMColorToken.named(color).rawValue),
                .integer(Int64((siblings.map(\.sortOrder).max() ?? -1) + 1)),
                .text(parentID), .real(Date().timeIntervalSince1970)
            ])
        guard let folder = try folder(id: id) else { throw RepositoryError.recordMissing }
        return folder
    }

    @discardableResult
    func updateFolder(id: String, title: String?, color: String?, parentID: String??, isFocusPinned: Bool?, statusIDs: [String]?) throws -> CRMFolderRecord {
        guard try folder(id: id) != nil else { throw RepositoryError.recordMissing }
        if let title {
            let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard name.isEmpty == false else { throw RepositoryError.emptyName }
            try execute("UPDATE crm_folders SET title = ? WHERE id = ?", values: [.text(name), .text(id)])
        }
        if let color {
            try execute("UPDATE crm_folders SET color = ? WHERE id = ?",
                        values: [.text(CRMColorToken.named(color).rawValue), .text(id)])
        }
        if let parentID {
            let all = try folders()
            if let newParent = parentID {
                guard newParent != id else { throw RepositoryError.folderCycle }
                guard try optionExists(table: "crm_folders", id: newParent) else { throw RepositoryError.invalidFolder }
                guard CRMProjection.isDescendant(newParent, of: id, in: all) == false else { throw RepositoryError.folderCycle }
            }
            let siblings = all.filter { $0.parentID == parentID && $0.id != id }
            try execute("UPDATE crm_folders SET parent_id = ?, sort_order = ? WHERE id = ?",
                        values: [.text(parentID), .integer(Int64((siblings.map(\.sortOrder).max() ?? -1) + 1)), .text(id)])
        }
        if let isFocusPinned {
            try execute("""
                UPDATE crm_folders SET is_focus_pinned = ?,
                    focus_pinned_at = CASE WHEN ? = 1 THEN ? ELSE NULL END WHERE id = ?
                """, values: [.integer(isFocusPinned ? 1 : 0), .integer(isFocusPinned ? 1 : 0),
                              .real(Date().timeIntervalSince1970), .text(id)])
        }
        if let statusIDs {
            let unique = orderedUnique(statusIDs)
            for statusID in unique where try optionExists(table: "crm_statuses", id: statusID) == false {
                throw RepositoryError.invalidStatus
            }
            try execute("UPDATE crm_folders SET status_ids = ? WHERE id = ?",
                        values: [.text(unique.isEmpty ? nil : try encode(unique)), .text(id)])
        }
        guard let folder = try folder(id: id) else { throw RepositoryError.recordMissing }
        return folder
    }

    /// Subfolders move up to the deleted folder's parent and chats simply lose
    /// the reference. No chat is ever deleted. Native `CRMCatalog.deleteFolder`.
    func deleteFolder(id: String) throws {
        guard let folder = try folder(id: id) else { throw RepositoryError.recordMissing }
        try execute("DELETE FROM crm_project_accesses WHERE project_id = ?", values: [.text(id)])
        try execute("UPDATE crm_folders SET parent_id = ? WHERE parent_id = ?",
                    values: [.text(folder.parentID), .text(id)])
        try execute("UPDATE crm_chats SET project_id = NULL WHERE project_id = ?", values: [.text(id)])
        for chat in try allChats() where chat.additionalProjectIDs.contains(id) {
            try execute("UPDATE crm_chats SET additional_project_ids = ? WHERE telegram_id = ?",
                        values: [.text(try encode(chat.additionalProjectIDs.filter { $0 != id })),
                                 .text(String(chat.telegramID))])
        }
        try execute("DELETE FROM crm_folders WHERE id = ?", values: [.text(id)])
    }

    func reorderFolders(ids: [String]) throws {
        for (index, id) in ids.enumerated() {
            try execute("UPDATE crm_folders SET sort_order = ? WHERE id = ?",
                        values: [.integer(Int64(index)), .text(id)])
        }
    }

    // MARK: - Статусы

    func statuses() throws -> [CRMStatusRecord] {
        try query("SELECT * FROM crm_statuses ORDER BY sort_order, title").map(makeStatus)
    }

    @discardableResult
    func createStatus(title: String, color: String?) throws -> CRMStatusRecord {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard name.isEmpty == false else { throw RepositoryError.emptyName }
        let id = "user-\(UUID().uuidString.lowercased())"
        let order = (try statuses().map(\.sortOrder).max() ?? -1) + 1
        try execute("""
            INSERT INTO crm_statuses(id, title, color, sort_order, role, is_system, is_hidden)
            VALUES (?, ?, ?, ?, 'custom', 0, 0)
            """, values: [.text(id), .text(name), .text(CRMColorToken.named(color).rawValue), .integer(Int64(order))])
        guard let status = try statuses().first(where: { $0.id == id }) else { throw RepositoryError.recordMissing }
        return status
    }

    @discardableResult
    func updateStatus(id: String, title: String?, color: String?, isHidden: Bool?) throws -> CRMStatusRecord {
        guard try statuses().contains(where: { $0.id == id }) else { throw RepositoryError.recordMissing }
        if let title {
            let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard name.isEmpty == false else { throw RepositoryError.emptyName }
            // Only the label changes. `id` and `role` are untouched, so every
            // chat keeps its status and all behaviour stays put.
            try execute("UPDATE crm_statuses SET title = ? WHERE id = ?", values: [.text(name), .text(id)])
        }
        if let color {
            try execute("UPDATE crm_statuses SET color = ? WHERE id = ?",
                        values: [.text(CRMColorToken.named(color).rawValue), .text(id)])
        }
        if let isHidden {
            try execute("UPDATE crm_statuses SET is_hidden = ? WHERE id = ?",
                        values: [.integer(isHidden ? 1 : 0), .text(id)])
        }
        guard let status = try statuses().first(where: { $0.id == id }) else { throw RepositoryError.recordMissing }
        return status
    }

    /// Deletes a status, first moving every chat that used it onto
    /// `replacementID`. Never leaves a chat pointing at a status that is gone,
    /// and refuses to delete a seeded one.
    func deleteStatus(id: String, replacementID: String?) throws {
        guard let status = try statuses().first(where: { $0.id == id }) else { throw RepositoryError.recordMissing }
        guard status.isSystem == false else { throw RepositoryError.systemStatus }
        let fallback = replacementID ?? CRMStatusSeed.none
        guard try optionExists(table: "crm_statuses", id: fallback) else { throw RepositoryError.invalidStatus }
        try execute("UPDATE crm_chats SET status_id = ? WHERE status_id = ?", values: [.text(fallback), .text(id)])
        for folder in try folders() where folder.statusIDs.contains(id) {
            let remaining = folder.statusIDs.filter { $0 != id }
            try execute("UPDATE crm_folders SET status_ids = ? WHERE id = ?",
                        values: [.text(remaining.isEmpty ? nil : try encode(remaining)), .text(folder.id)])
        }
        try execute("DELETE FROM crm_statuses WHERE id = ?", values: [.text(id)])
    }

    func reorderStatuses(ids: [String]) throws {
        for (index, id) in ids.enumerated() {
            try execute("UPDATE crm_statuses SET sort_order = ? WHERE id = ?",
                        values: [.integer(Int64(index)), .text(id)])
        }
    }

    // MARK: - Метки и ярлыки

    func tags() throws -> [CRMTagRecord] {
        try query("SELECT * FROM crm_tags ORDER BY sort_order, title").map {
            CRMTagRecord(id: text($0, "id") ?? "", title: text($0, "title") ?? "",
                         color: text($0, "color") ?? "blue", sortOrder: Int(int($0, "sort_order")))
        }
    }

    func labels() throws -> [CRMLabelRecord] {
        try query("SELECT * FROM crm_labels ORDER BY sort_order, title").map {
            CRMLabelRecord(id: text($0, "id") ?? "", title: text($0, "title") ?? "",
                           color: text($0, "color") ?? "purple", sortOrder: Int(int($0, "sort_order")))
        }
    }

    @discardableResult
    func createVocabulary(table: String, title: String, color: String?) throws -> (id: String, title: String, color: String) {
        try requireVocabulary(table)
        let name = normalizedName(title)
        guard name.isEmpty == false else { throw RepositoryError.emptyName }
        let token = CRMColorToken.named(color ?? (table == "crm_tags" ? "blue" : "purple")).rawValue
        let id = try upsertVocabulary(table: table, name: name, color: token)
        return (id, name, token)
    }

    func updateVocabulary(table: String, id: String, title: String?, color: String?) throws {
        try requireVocabulary(table)
        guard try optionExists(table: table, id: id) else { throw RepositoryError.recordMissing }
        if let title {
            let name = normalizedName(title)
            guard name.isEmpty == false else { throw RepositoryError.emptyName }
            // `title` is unique in the schema; refuse a collision rather than trap.
            let clash = try query("SELECT id FROM \(table) WHERE lower(title) = lower(?) AND id <> ?",
                                  values: [.text(name), .text(id)])
            guard clash.isEmpty else { throw RepositoryError.duplicateName }
            try execute("UPDATE \(table) SET title = ? WHERE id = ?", values: [.text(name), .text(id)])
        }
        if let color {
            try execute("UPDATE \(table) SET color = ? WHERE id = ?",
                        values: [.text(CRMColorToken.named(color).rawValue), .text(id)])
        }
    }

    /// Deleting a tag or label detaches it from every chat first, so no chat is
    /// left pointing at something that is gone.
    func deleteVocabulary(table: String, id: String) throws {
        try requireVocabulary(table)
        let column = table == "crm_tags" ? "tag_ids" : "label_ids"
        for chat in try allChats() {
            let current = table == "crm_tags" ? chat.tagIDs : chat.labelIDs
            guard current.contains(id) else { continue }
            try execute("UPDATE crm_chats SET \(column) = ? WHERE telegram_id = ?",
                        values: [.text(try encode(current.filter { $0 != id })), .text(String(chat.telegramID))])
        }
        try execute("DELETE FROM \(table) WHERE id = ?", values: [.text(id)])
    }

    // MARK: - Задачи

    func createTask(
        telegramID: Int64?,
        title: String,
        dueDate: Date?,
        hasExplicitTime: Bool = false,
        note: String = "",
        priority: CRMTaskPriority = .none
    ) throws -> CRMTaskRecord {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard name.isEmpty == false else { throw RepositoryError.emptyTask }
        if let telegramID { guard try chat(telegramID: telegramID) != nil else { throw RepositoryError.recordMissing } }
        let id = UUID().uuidString.lowercased()
        let order = (try allTasks().map(\.sortOrder).max() ?? -1) + 1
        try execute("""
            INSERT INTO crm_tasks(id, title, due_date, is_completed, telegram_chat_id, sort_order,
                                  has_explicit_time, note, priority, created_at)
            VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?)
            """, values: [.text(id), .text(name), .real(dueDate?.timeIntervalSince1970),
                          .text(telegramID.map(String.init)), .integer(Int64(order)),
                          .integer(dueDate != nil && hasExplicitTime ? 1 : 0),
                          .text(note.trimmingCharacters(in: .whitespacesAndNewlines)), .text(priority.rawValue),
                          .real(Date().timeIntervalSince1970)])
        guard let task = try task(id: id) else { throw RepositoryError.recordMissing }
        return task
    }

    func task(id: String) throws -> CRMTaskRecord? {
        try query("SELECT * FROM crm_tasks WHERE id = ?", values: [.text(id)]).first.map(makeTask)
    }

    func toggleTask(id: String) throws -> CRMTaskRecord {
        try execute("""
            UPDATE crm_tasks SET is_completed = 1 - is_completed,
                completed_at = CASE WHEN is_completed = 0 THEN ? ELSE NULL END
            WHERE id = ?
            """, values: [.real(Date().timeIntervalSince1970), .text(id)])
        guard let task = try task(id: id) else { throw RepositoryError.recordMissing }
        return task
    }

    func updateTask(
        id: String,
        title: String?,
        dueDate: Date?,
        clearDueDate: Bool?,
        hasExplicitTime: Bool? = nil,
        note: String? = nil,
        priority: CRMTaskPriority? = nil
    ) throws -> CRMTaskRecord {
        guard try task(id: id) != nil else { throw RepositoryError.recordMissing }
        if let title {
            let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard name.isEmpty == false else { throw RepositoryError.emptyTask }
            try execute("UPDATE crm_tasks SET title = ? WHERE id = ?", values: [.text(name), .text(id)])
        }
        if let dueDate {
            try execute("UPDATE crm_tasks SET due_date = ? WHERE id = ?",
                        values: [.real(dueDate.timeIntervalSince1970), .text(id)])
        } else if clearDueDate == true {
            try execute("UPDATE crm_tasks SET due_date = NULL, has_explicit_time = 0 WHERE id = ?", values: [.text(id)])
        }
        if let hasExplicitTime, clearDueDate != true {
            try execute("UPDATE crm_tasks SET has_explicit_time = ? WHERE id = ?",
                        values: [.integer(hasExplicitTime ? 1 : 0), .text(id)])
        }
        if let note {
            try execute("UPDATE crm_tasks SET note = ? WHERE id = ?",
                        values: [.text(note.trimmingCharacters(in: .whitespacesAndNewlines)), .text(id)])
        }
        if let priority {
            try execute("UPDATE crm_tasks SET priority = ? WHERE id = ?", values: [.text(priority.rawValue), .text(id)])
        }
        guard let task = try task(id: id) else { throw RepositoryError.recordMissing }
        return task
    }

    func deleteTask(id: String) throws {
        try execute("DELETE FROM crm_tasks WHERE id = ?", values: [.text(id)])
    }

    func tasks(telegramID: Int64) throws -> [CRMTaskRecord] {
        try query("""
            SELECT * FROM crm_tasks WHERE telegram_chat_id = ?
            ORDER BY is_completed, COALESCE(due_date, 1e18), sort_order
            """, values: [.text(String(telegramID))]).map(makeTask)
    }

    func allTasks() throws -> [CRMTaskRecord] {
        try query("SELECT * FROM crm_tasks ORDER BY COALESCE(due_date, 1e18), sort_order").map(makeTask)
    }

    func allOpenTasks() throws -> [CRMTaskRecord] {
        try allTasks().filter { $0.isCompleted == false }
    }

    // MARK: - Доступы и полезные ссылки

    func clientAccesses(telegramID: Int64) throws -> [CRMClientAccessRecord] {
        try query("""
            SELECT * FROM crm_client_accesses WHERE telegram_chat_id = ?
            ORDER BY sort_order, title
            """, values: [.text(String(telegramID))]).map(makeClientAccess)
    }

    func clientAccess(id: String) throws -> CRMClientAccessRecord? {
        try query("SELECT * FROM crm_client_accesses WHERE id = ?", values: [.text(id)]).first.map(makeClientAccess)
    }

    @discardableResult
    func createClientAccess(telegramID: Int64, title: String, login: String, url: String, note: String) throws -> CRMClientAccessRecord {
        guard try chat(telegramID: telegramID) != nil else { throw RepositoryError.recordMissing }
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard name.isEmpty == false else { throw RepositoryError.emptyName }
        let id = UUID().uuidString.lowercased()
        let order = (try clientAccesses(telegramID: telegramID).map(\.sortOrder).max() ?? -1) + 1
        try execute("""
            INSERT INTO crm_client_accesses(id, telegram_chat_id, title, login, url, note, sort_order)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """, values: [
                .text(id), .text(String(telegramID)), .text(name), .text(login.trimmingCharacters(in: .whitespacesAndNewlines)),
                .text(url.trimmingCharacters(in: .whitespacesAndNewlines)), .text(note.trimmingCharacters(in: .whitespacesAndNewlines)),
                .integer(Int64(order))
            ])
        guard let access = try clientAccess(id: id) else { throw RepositoryError.recordMissing }
        return access
    }

    @discardableResult
    func updateClientAccess(id: String, title: String?, login: String?, url: String?, note: String?) throws -> CRMClientAccessRecord {
        guard try clientAccess(id: id) != nil else { throw RepositoryError.recordMissing }
        if let title {
            let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard name.isEmpty == false else { throw RepositoryError.emptyName }
            try execute("UPDATE crm_client_accesses SET title = ? WHERE id = ?", values: [.text(name), .text(id)])
        }
        if let login { try execute("UPDATE crm_client_accesses SET login = ? WHERE id = ?", values: [.text(login.trimmingCharacters(in: .whitespacesAndNewlines)), .text(id)]) }
        if let url { try execute("UPDATE crm_client_accesses SET url = ? WHERE id = ?", values: [.text(url.trimmingCharacters(in: .whitespacesAndNewlines)), .text(id)]) }
        if let note { try execute("UPDATE crm_client_accesses SET note = ? WHERE id = ?", values: [.text(note.trimmingCharacters(in: .whitespacesAndNewlines)), .text(id)]) }
        guard let access = try clientAccess(id: id) else { throw RepositoryError.recordMissing }
        return access
    }

    func deleteClientAccess(id: String) throws {
        guard try clientAccess(id: id) != nil else { throw RepositoryError.recordMissing }
        try execute("DELETE FROM crm_client_accesses WHERE id = ?", values: [.text(id)])
    }

    func projectAccesses(projectID: String) throws -> [CRMProjectAccessRecord] {
        try query("""
            SELECT * FROM crm_project_accesses WHERE project_id = ?
            ORDER BY sort_order, title
            """, values: [.text(projectID)]).map(makeProjectAccess)
    }

    func allProjectAccesses() throws -> [CRMProjectAccessRecord] {
        try query("SELECT * FROM crm_project_accesses ORDER BY project_id, sort_order, title")
            .map(makeProjectAccess)
    }

    func projectAccess(id: String) throws -> CRMProjectAccessRecord? {
        try query("SELECT * FROM crm_project_accesses WHERE id = ?", values: [.text(id)])
            .first.map(makeProjectAccess)
    }

    func projectAccess(sourceKey: String) throws -> CRMProjectAccessRecord? {
        try query("SELECT * FROM crm_project_accesses WHERE source_key = ?", values: [.text(sourceKey)])
            .first.map(makeProjectAccess)
    }

    @discardableResult
    func createProjectAccess(
        projectID: String,
        sourceKey: String,
        sourceName: String,
        title: String
    ) throws -> CRMProjectAccessRecord {
        guard try folder(id: projectID) != nil else { throw RepositoryError.recordMissing }
        guard sourceKey.isEmpty == false else { throw RepositoryError.invalidProjectAccessMapping }
        if let existing = try projectAccess(sourceKey: sourceKey) {
            guard existing.projectID == projectID else { throw RepositoryError.projectAccessMappingConflict }
            return existing
        }

        let id = UUID().uuidString.lowercased()
        let order = (try projectAccesses(projectID: projectID).count)
        try execute("""
            INSERT INTO crm_project_accesses(
                id, project_id, source_key, source_name, title, login,
                login_sync_state, password_sync_state, sort_order
            ) VALUES (?, ?, ?, ?, ?, '', 'initial', 'initial', ?)
            """, values: [
                .text(id), .text(projectID), .text(sourceKey), .text(sourceName),
                .text(title.isEmpty ? sourceName : title), .integer(Int64(order))
            ])
        guard let access = try projectAccess(id: id) else { throw RepositoryError.recordMissing }
        return access
    }

    @discardableResult
    func remapProjectAccess(id: String, projectID: String, sourceKey: String, sourceName: String, title: String) throws -> CRMProjectAccessRecord {
        guard try folder(id: projectID) != nil, try projectAccess(id: id) != nil else {
            throw RepositoryError.recordMissing
        }
        guard sourceKey.isEmpty == false else { throw RepositoryError.invalidProjectAccessMapping }
        if let existing = try projectAccess(sourceKey: sourceKey), existing.id != id {
            throw RepositoryError.projectAccessMappingConflict
        }
        try execute("""
            UPDATE crm_project_accesses
            SET project_id = ?, source_key = ?, source_name = ?, title = ?
            WHERE id = ?
            """, values: [
                .text(projectID), .text(sourceKey), .text(sourceName),
                .text(title.isEmpty ? sourceName : title), .text(id)
            ])
        guard let access = try projectAccess(id: id) else { throw RepositoryError.recordMissing }
        return access
    }

    @discardableResult
    func updateProjectAccessMetadata(id: String, sourceName: String, title: String) throws -> CRMProjectAccessRecord {
        guard try projectAccess(id: id) != nil else { throw RepositoryError.recordMissing }
        try execute("""
            UPDATE crm_project_accesses SET source_name = ?, title = ? WHERE id = ?
            """, values: [.text(sourceName), .text(title.isEmpty ? sourceName : title), .text(id)])
        guard let access = try projectAccess(id: id) else { throw RepositoryError.recordMissing }
        return access
    }

    @discardableResult
    func updateProjectAccessLogin(id: String, login: String, syncState: String, syncedAt: Date?) throws -> CRMProjectAccessRecord {
        guard try projectAccess(id: id) != nil else { throw RepositoryError.recordMissing }
        try execute("""
            UPDATE crm_project_accesses
            SET login = ?, login_sync_state = ?, last_synced_at = COALESCE(?, last_synced_at)
            WHERE id = ?
            """, values: [
                .text(login), .text(syncState), .real(syncedAt?.timeIntervalSince1970), .text(id)
            ])
        guard let access = try projectAccess(id: id) else { throw RepositoryError.recordMissing }
        return access
    }

    @discardableResult
    func updateProjectAccessPasswordState(id: String, syncState: String, syncedAt: Date?) throws -> CRMProjectAccessRecord {
        guard try projectAccess(id: id) != nil else { throw RepositoryError.recordMissing }
        try execute("""
            UPDATE crm_project_accesses
            SET password_sync_state = ?, last_synced_at = COALESCE(?, last_synced_at)
            WHERE id = ?
            """, values: [.text(syncState), .real(syncedAt?.timeIntervalSince1970), .text(id)])
        guard let access = try projectAccess(id: id) else { throw RepositoryError.recordMissing }
        return access
    }

    func deleteProjectAccess(id: String) throws {
        guard try projectAccess(id: id) != nil else { throw RepositoryError.recordMissing }
        try execute("DELETE FROM crm_project_accesses WHERE id = ?", values: [.text(id)])
    }

    func usefulLinks(telegramID: Int64) throws -> [CRMUsefulLinkRecord] {
        try query("""
            SELECT * FROM crm_useful_links WHERE telegram_chat_id = ?
            ORDER BY sort_order, title
            """, values: [.text(String(telegramID))]).map(makeUsefulLink)
    }

    func usefulLink(id: String) throws -> CRMUsefulLinkRecord? {
        try query("SELECT * FROM crm_useful_links WHERE id = ?", values: [.text(id)]).first.map(makeUsefulLink)
    }

    @discardableResult
    func createUsefulLink(telegramID: Int64, title: String, url: String) throws -> CRMUsefulLinkRecord {
        guard try chat(telegramID: telegramID) != nil else { throw RepositoryError.recordMissing }
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard name.isEmpty == false else { throw RepositoryError.emptyName }
        let id = UUID().uuidString.lowercased()
        let order = (try usefulLinks(telegramID: telegramID).map(\.sortOrder).max() ?? -1) + 1
        try execute("""
            INSERT INTO crm_useful_links(id, telegram_chat_id, title, url, sort_order)
            VALUES (?, ?, ?, ?, ?)
            """, values: [.text(id), .text(String(telegramID)), .text(name), .text(url), .integer(Int64(order))])
        guard let link = try usefulLink(id: id) else { throw RepositoryError.recordMissing }
        return link
    }

    @discardableResult
    func updateUsefulLink(id: String, title: String?, url: String?) throws -> CRMUsefulLinkRecord {
        guard try usefulLink(id: id) != nil else { throw RepositoryError.recordMissing }
        if let title {
            let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard name.isEmpty == false else { throw RepositoryError.emptyName }
            try execute("UPDATE crm_useful_links SET title = ? WHERE id = ?", values: [.text(name), .text(id)])
        }
        if let url { try execute("UPDATE crm_useful_links SET url = ? WHERE id = ?", values: [.text(url), .text(id)]) }
        guard let link = try usefulLink(id: id) else { throw RepositoryError.recordMissing }
        return link
    }

    func deleteUsefulLink(id: String) throws {
        guard try usefulLink(id: id) != nil else { throw RepositoryError.recordMissing }
        try execute("DELETE FROM crm_useful_links WHERE id = ?", values: [.text(id)])
    }

    // MARK: - Ссылки Фокуса

    func focusLinks() throws -> [CRMFocusLink] {
        try query("SELECT * FROM crm_focus_links ORDER BY sort_order, rowid").map(makeFocusLink)
    }

    @discardableResult
    func createFocusLink(title: String, url: String) throws -> CRMFocusLink {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard name.isEmpty == false else { throw RepositoryError.emptyName }
        let id = UUID().uuidString.lowercased()
        let order = (try focusLinks().map(\.sortOrder).max() ?? -1) + 1
        try execute(
            "INSERT INTO crm_focus_links(id, title, url, sort_order) VALUES (?, ?, ?, ?)",
            values: [.text(id), .text(name), .text(url), .integer(Int64(order))]
        )
        guard let link = try focusLinks().first(where: { $0.id == id }) else { throw RepositoryError.recordMissing }
        return link
    }

    @discardableResult
    func updateFocusLink(id: String, title: String?, url: String?, sortOrder: Int? = nil) throws -> CRMFocusLink {
        guard try focusLinks().contains(where: { $0.id == id }) else { throw RepositoryError.recordMissing }
        if let title {
            let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard name.isEmpty == false else { throw RepositoryError.emptyName }
            try execute("UPDATE crm_focus_links SET title = ? WHERE id = ?", values: [.text(name), .text(id)])
        }
        if let url { try execute("UPDATE crm_focus_links SET url = ? WHERE id = ?", values: [.text(url), .text(id)]) }
        if let sortOrder {
            try execute("UPDATE crm_focus_links SET sort_order = ? WHERE id = ?", values: [.integer(Int64(sortOrder)), .text(id)])
        }
        guard let link = try focusLinks().first(where: { $0.id == id }) else { throw RepositoryError.recordMissing }
        return link
    }

    func deleteFocusLink(id: String) throws {
        guard try focusLinks().contains(where: { $0.id == id }) else { throw RepositoryError.recordMissing }
        try execute("DELETE FROM crm_focus_links WHERE id = ?", values: [.text(id)])
    }

    // MARK: - Заметки Фокуса

    func focusWorkspaceNotes() throws -> [CRMFocusWorkspaceNote] {
        try query("SELECT * FROM crm_focus_notes ORDER BY updated_at DESC, created_at DESC").map(makeFocusWorkspaceNote)
    }

    @discardableResult
    func createFocusWorkspaceNote(title: String, text: String) throws -> CRMFocusWorkspaceNote {
        let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedText = text.trimmingCharacters(in: .whitespacesAndNewlines)

        guard trimmedTitle.isEmpty == false else { throw RepositoryError.emptyName }
        guard trimmedText.isEmpty == false else { throw RepositoryError.emptyTask }

        let id = UUID().uuidString.lowercased()
        let now = Date()

        try execute(
            "INSERT INTO crm_focus_notes(id, title, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            values: [
                .text(id),
                .text(trimmedTitle),
                .text(trimmedText),
                .real(now.timeIntervalSince1970),
                .real(now.timeIntervalSince1970)
            ]
        )

        guard let note = try focusWorkspaceNotes().first(where: { $0.id == id }) else {
            throw RepositoryError.recordMissing
        }

        return note
    }

    @discardableResult
    func updateFocusWorkspaceNote(id: String, title: String, text: String) throws -> CRMFocusWorkspaceNote {
        let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedText = text.trimmingCharacters(in: .whitespacesAndNewlines)

        guard trimmedTitle.isEmpty == false else { throw RepositoryError.emptyName }
        guard trimmedText.isEmpty == false else { throw RepositoryError.emptyTask }

        try execute(
            "UPDATE crm_focus_notes SET title = ?, text = ?, updated_at = ? WHERE id = ?",
            values: [
                .text(trimmedTitle),
                .text(trimmedText),
                .real(Date().timeIntervalSince1970),
                .text(id)
            ]
        )

        guard let note = try focusWorkspaceNotes().first(where: { $0.id == id }) else {
            throw RepositoryError.recordMissing
        }

        return note
    }

    func deleteFocusWorkspaceNote(id: String) throws {
        try execute("DELETE FROM crm_focus_notes WHERE id = ?", values: [.text(id)])
    }

    // MARK: - Схема

    private func migrate() throws {
        try execute("""
            CREATE TABLE IF NOT EXISTS crm_chats (
                telegram_id TEXT PRIMARY KEY, title TEXT NOT NULL, username TEXT, preview TEXT NOT NULL DEFAULT '',
                last_message_at REAL, unread_count INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'unknown',
                visibility TEXT NOT NULL DEFAULT 'undecided', visibility_source TEXT NOT NULL DEFAULT 'default',
                status_id TEXT NOT NULL DEFAULT 'needs-action', project_id TEXT, additional_project_ids TEXT NOT NULL DEFAULT '[]',
                priority TEXT NOT NULL DEFAULT 'none', is_archived INTEGER NOT NULL DEFAULT 0,
                note_text TEXT NOT NULL DEFAULT '', next_action TEXT NOT NULL DEFAULT '', next_action_due_at REAL,
                tariff_name TEXT, tariff_price TEXT, tariff_period TEXT,
                tag_ids TEXT NOT NULL DEFAULT '[]', label_ids TEXT NOT NULL DEFAULT '[]',
                is_focus_pinned INTEGER NOT NULL DEFAULT 0, focus_pinned_at REAL,
                is_note_focus_pinned INTEGER NOT NULL DEFAULT 0, note_focus_pinned_at REAL,
                note_updated_at REAL, detected_project_name TEXT
            )
            """)
        try execute("""
            CREATE TABLE IF NOT EXISTS crm_statuses (
                id TEXT PRIMARY KEY, title TEXT NOT NULL, color TEXT NOT NULL, sort_order INTEGER NOT NULL,
                role TEXT NOT NULL, is_system INTEGER NOT NULL DEFAULT 1, is_hidden INTEGER NOT NULL DEFAULT 0
            )
            """)
        try execute("""
            CREATE TABLE IF NOT EXISTS crm_folders (
                id TEXT PRIMARY KEY, title TEXT NOT NULL, color TEXT NOT NULL, sort_order INTEGER NOT NULL,
                parent_id TEXT, is_archived INTEGER NOT NULL DEFAULT 0, is_focus_pinned INTEGER NOT NULL DEFAULT 0
            )
            """)
        try execute("CREATE TABLE IF NOT EXISTS crm_tags (id TEXT PRIMARY KEY, title TEXT NOT NULL UNIQUE, color TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0)")
        try execute("CREATE TABLE IF NOT EXISTS crm_labels (id TEXT PRIMARY KEY, title TEXT NOT NULL UNIQUE, color TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0)")
        try execute("CREATE TABLE IF NOT EXISTS crm_tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, due_date REAL, is_completed INTEGER NOT NULL DEFAULT 0, telegram_chat_id TEXT, sort_order INTEGER NOT NULL DEFAULT 0)")
        try execute("CREATE TABLE IF NOT EXISTS crm_focus_notes (id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, created_at REAL NOT NULL, updated_at REAL NOT NULL)")
        try execute("""
            CREATE TABLE IF NOT EXISTS crm_client_accesses (
                id TEXT PRIMARY KEY, telegram_chat_id TEXT NOT NULL, title TEXT NOT NULL,
                login TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
                sort_order INTEGER NOT NULL DEFAULT 0
            )
            """)
        try execute("""
            CREATE TABLE IF NOT EXISTS crm_project_accesses (
                id TEXT PRIMARY KEY, project_id TEXT NOT NULL, source_key TEXT NOT NULL UNIQUE,
                source_name TEXT NOT NULL, title TEXT NOT NULL, login TEXT NOT NULL DEFAULT '',
                login_sync_state TEXT NOT NULL DEFAULT 'initial',
                password_sync_state TEXT NOT NULL DEFAULT 'initial',
                last_synced_at REAL, sort_order INTEGER NOT NULL DEFAULT 0
            )
            """)
        try execute("CREATE INDEX IF NOT EXISTS idx_crm_project_accesses_project ON crm_project_accesses(project_id, sort_order)")
        try execute("""
            CREATE TABLE IF NOT EXISTS crm_useful_links (
                id TEXT PRIMARY KEY, telegram_chat_id TEXT NOT NULL, title TEXT NOT NULL,
                url TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0
            )
            """)

        try execute("""
            CREATE TABLE IF NOT EXISTS crm_focus_links (
                id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0
            )
            """)

        try rebuildFoldersWithoutUniqueTitle()
        try addColumnIfMissing(table: "crm_chats", column: "mcp", definition: "TEXT")
        try addColumnIfMissing(table: "crm_chats", column: "agent_project", definition: "TEXT")
        try addColumnIfMissing(table: "crm_chats", column: "migrated_from", definition: "TEXT")
        try addColumnIfMissing(table: "crm_folders", column: "focus_pinned_at", definition: "REAL")
        try addColumnIfMissing(table: "crm_folders", column: "status_ids", definition: "TEXT")
        try addColumnIfMissing(table: "crm_folders", column: "created_at", definition: "REAL")
        try addColumnIfMissing(table: "crm_tasks", column: "has_explicit_time", definition: "INTEGER")
        try addColumnIfMissing(table: "crm_tasks", column: "note", definition: "TEXT NOT NULL DEFAULT ''")
        try addColumnIfMissing(table: "crm_tasks", column: "priority", definition: "TEXT NOT NULL DEFAULT 'none'")
        try addColumnIfMissing(table: "crm_tasks", column: "created_at", definition: "REAL")
        try addColumnIfMissing(table: "crm_tasks", column: "completed_at", definition: "REAL")
        try addColumnIfMissing(
            table: "crm_focus_notes",
            column: "title",
            definition: "TEXT NOT NULL DEFAULT ''"
        )

        // Legacy notes had only one text field. Give them a usable title
        // without changing or losing their original body.
        try execute("""
            UPDATE crm_focus_notes
            SET title = replace(
                replace(substr(trim(text), 1, 80), char(10), ' '),
                char(13),
                ' '
            )
            WHERE trim(title) = ''
            """)

        try execute("CREATE INDEX IF NOT EXISTS idx_crm_chats_last_message ON crm_chats(last_message_at DESC)")
        try execute("CREATE INDEX IF NOT EXISTS idx_crm_tasks_chat ON crm_tasks(telegram_chat_id, is_completed, due_date)")
        try execute("CREATE INDEX IF NOT EXISTS idx_crm_focus_notes_updated ON crm_focus_notes(updated_at DESC)")
        try execute("CREATE INDEX IF NOT EXISTS idx_crm_folders_parent ON crm_folders(parent_id, sort_order)")
        try execute("CREATE INDEX IF NOT EXISTS idx_crm_client_accesses_chat ON crm_client_accesses(telegram_chat_id, sort_order)")
        try execute("CREATE INDEX IF NOT EXISTS idx_crm_useful_links_chat ON crm_useful_links(telegram_chat_id, sort_order)")
    }

    /// An earlier schema declared `crm_folders.title` unique, which made two
    /// subfolders with the same name under different parents impossible —
    /// "Договоры" may legitimately exist under several clients. SQLite cannot
    /// drop a constraint, so the table is rebuilt once, carrying every row over.
    private func rebuildFoldersWithoutUniqueTitle() throws {
        let schema = try query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'crm_folders'")
            .compactMap { text($0, "sql") }.first ?? ""
        guard schema.contains("UNIQUE") else { return }
        try execute("""
            CREATE TABLE crm_folders_rebuilt (
                id TEXT PRIMARY KEY, title TEXT NOT NULL, color TEXT NOT NULL, sort_order INTEGER NOT NULL,
                parent_id TEXT, is_archived INTEGER NOT NULL DEFAULT 0, is_focus_pinned INTEGER NOT NULL DEFAULT 0,
                focus_pinned_at REAL, status_ids TEXT, created_at REAL
            )
            """)
        try execute("""
            INSERT INTO crm_folders_rebuilt (id, title, color, sort_order, parent_id, is_archived, is_focus_pinned)
            SELECT id, title, color, sort_order, parent_id, is_archived, is_focus_pinned FROM crm_folders
            """)
        try execute("DROP TABLE crm_folders")
        try execute("ALTER TABLE crm_folders_rebuilt RENAME TO crm_folders")
    }

    private func addColumnIfMissing(table: String, column: String, definition: String) throws {
        let existing = try query("PRAGMA table_info(\(table))").compactMap { text($0, "name") }
        guard existing.contains(column) == false else { return }
        try execute("ALTER TABLE \(table) ADD COLUMN \(column) \(definition)")
    }

    private func seedReferenceData() throws {
        for status in CRMStatusSeed.all {
            try execute("""
                INSERT OR IGNORE INTO crm_statuses(id, title, color, sort_order, role, is_system, is_hidden)
                VALUES (?, ?, ?, ?, ?, 1, 0)
                """, values: [.text(status.id), .text(status.title), .text(status.color),
                              .integer(Int64(status.sortOrder)), .text(status.role)])
        }
        // Folders and vocabulary are seeded once, on a genuinely empty store.
        // Re-inserting them on every launch would resurrect anything deleted.
        if try query("SELECT id FROM crm_folders LIMIT 1").isEmpty {
            for (index, title) in ["WIA", "Home Fort", "Clinic Life", "Mirum Clinic", "NNAuto", "Jarotrans"].enumerated() {
                try execute("""
                    INSERT INTO crm_folders(id, title, color, sort_order, is_archived, is_focus_pinned, created_at)
                    VALUES (?, ?, 'blue', ?, 0, 0, ?)
                    """, values: [.text(UUID().uuidString.lowercased()), .text(title),
                                  .integer(Int64(index)), .real(Date().timeIntervalSince1970)])
            }
        }
        if try query("SELECT id FROM crm_tags LIMIT 1").isEmpty {
            for (index, title, color) in [(0, "Приоритет", "red"), (1, "Лид", "blue"), (2, "Напоминание", "orange")] {
                try execute("INSERT OR IGNORE INTO crm_tags(id, title, color, sort_order) VALUES (?, ?, ?, ?)",
                            values: [.text(UUID().uuidString.lowercased()), .text(title), .text(color), .integer(Int64(index))])
            }
        }
    }

    // MARK: - Row mapping

    private func makeChatRecord(_ row: SQLiteRow, tagTitles: [String: String], labelTitles: [String: String]) -> CRMChatRecord {
        let tagIDs = decodeStrings(text(row, "tag_ids"))
        let labelIDs = decodeStrings(text(row, "label_ids"))
        return CRMChatRecord(
            telegramID: Int64(text(row, "telegram_id") ?? "") ?? 0,
            title: text(row, "title") ?? "Чат Telegram",
            username: text(row, "username"),
            preview: text(row, "preview") ?? "",
            lastMessageAt: real(row, "last_message_at").map(Date.init(timeIntervalSince1970:)),
            unreadCount: Int(int(row, "unread_count")),
            kind: text(row, "kind") ?? "unknown",
            visibility: text(row, "visibility") ?? "undecided",
            visibilitySource: text(row, "visibility_source") ?? "default",
            statusID: text(row, "status_id") ?? CRMStatusSeed.needsAction,
            projectID: text(row, "project_id"),
            projectTitle: text(row, "project_title"),
            additionalProjectIDs: decodeStrings(text(row, "additional_project_ids")),
            priority: text(row, "priority") ?? "none",
            isArchived: int(row, "is_archived") != 0,
            noteText: text(row, "note_text") ?? "",
            nextAction: text(row, "next_action") ?? "",
            nextActionDueAt: real(row, "next_action_due_at").map(Date.init(timeIntervalSince1970:)),
            tariffName: text(row, "tariff_name"),
            tariffPrice: text(row, "tariff_price"),
            tariffPeriod: text(row, "tariff_period"),
            mcp: text(row, "mcp"),
            agentProject: text(row, "agent_project"),
            tagIDs: tagIDs,
            labelIDs: labelIDs,
            tagNames: tagIDs.compactMap { tagTitles[$0] },
            labelNames: labelIDs.compactMap { labelTitles[$0] },
            isFocusPinned: int(row, "is_focus_pinned") != 0,
            focusPinnedAt: real(row, "focus_pinned_at").map(Date.init(timeIntervalSince1970:)),
            isNoteFocusPinned: int(row, "is_note_focus_pinned") != 0,
            noteFocusPinnedAt: real(row, "note_focus_pinned_at").map(Date.init(timeIntervalSince1970:)),
            noteUpdatedAt: real(row, "note_updated_at").map(Date.init(timeIntervalSince1970:)),
            detectedProjectName: text(row, "detected_project_name"),
            migratedFrom: text(row, "migrated_from")
        )
    }

    private func makeFolder(_ row: SQLiteRow) -> CRMFolderRecord {
        CRMFolderRecord(
            id: text(row, "id") ?? "",
            title: text(row, "title") ?? "",
            color: text(row, "color") ?? "blue",
            sortOrder: Int(int(row, "sort_order")),
            parentID: text(row, "parent_id"),
            isArchived: int(row, "is_archived") != 0,
            isFocusPinned: int(row, "is_focus_pinned") != 0,
            focusPinnedAt: real(row, "focus_pinned_at").map(Date.init(timeIntervalSince1970:)),
            statusIDs: decodeStrings(text(row, "status_ids"))
        )
    }

    private func makeStatus(_ row: SQLiteRow) -> CRMStatusRecord {
        CRMStatusRecord(
            id: text(row, "id") ?? "",
            title: text(row, "title") ?? "",
            color: text(row, "color") ?? "gray",
            sortOrder: Int(int(row, "sort_order")),
            role: text(row, "role") ?? "custom",
            isSystem: int(row, "is_system") != 0,
            isHidden: int(row, "is_hidden") != 0
        )
    }

    private func makeTask(_ row: SQLiteRow) -> CRMTaskRecord {
        CRMTaskRecord(
            id: text(row, "id") ?? "",
            title: text(row, "title") ?? "",
            dueDate: real(row, "due_date").map(Date.init(timeIntervalSince1970:)),
            isCompleted: int(row, "is_completed") != 0,
            telegramChatID: text(row, "telegram_chat_id").flatMap(Int64.init),
            sortOrder: Int(int(row, "sort_order")),
            hasExplicitTime: int(row, "has_explicit_time") != 0,
            note: text(row, "note") ?? "",
            priority: text(row, "priority").flatMap(CRMTaskPriority.init(rawValue:)) ?? .none,
            createdAt: real(row, "created_at").map(Date.init(timeIntervalSince1970:)),
            completedAt: real(row, "completed_at").map(Date.init(timeIntervalSince1970:))
        )
    }

    private func makeFocusWorkspaceNote(_ row: SQLiteRow) -> CRMFocusWorkspaceNote {
        CRMFocusWorkspaceNote(
            id: text(row, "id") ?? "",
            title: text(row, "title") ?? "",
            text: text(row, "text") ?? "",
            createdAt: real(row, "created_at").map(Date.init(timeIntervalSince1970:)) ?? Date(),
            updatedAt: real(row, "updated_at").map(Date.init(timeIntervalSince1970:)) ?? Date()
        )
    }

    private func makeClientAccess(_ row: SQLiteRow) -> CRMClientAccessRecord {
        CRMClientAccessRecord(
            id: text(row, "id") ?? "",
            telegramChatID: text(row, "telegram_chat_id").flatMap(Int64.init) ?? 0,
            title: text(row, "title") ?? "",
            login: text(row, "login") ?? "",
            url: text(row, "url") ?? "",
            note: text(row, "note") ?? "",
            sortOrder: Int(int(row, "sort_order"))
        )
    }

    private func makeProjectAccess(_ row: SQLiteRow) -> CRMProjectAccessRecord {
        CRMProjectAccessRecord(
            id: text(row, "id") ?? "",
            projectID: text(row, "project_id") ?? "",
            title: text(row, "title") ?? "",
            sourceName: text(row, "source_name") ?? "",
            sourceKey: text(row, "source_key") ?? "",
            login: text(row, "login") ?? "",
            loginSyncState: text(row, "login_sync_state") ?? "initial",
            passwordSyncState: text(row, "password_sync_state") ?? "initial",
            lastSyncedAt: real(row, "last_synced_at").map(Date.init(timeIntervalSince1970:))
        )
    }

    private func makeFocusLink(_ row: SQLiteRow) -> CRMFocusLink {
        CRMFocusLink(
            id: text(row, "id") ?? "",
            title: text(row, "title") ?? "",
            url: text(row, "url") ?? "",
            sortOrder: Int(int(row, "sort_order"))
        )
    }

    private func makeUsefulLink(_ row: SQLiteRow) -> CRMUsefulLinkRecord {
        CRMUsefulLinkRecord(
            id: text(row, "id") ?? "",
            telegramChatID: text(row, "telegram_chat_id").flatMap(Int64.init) ?? 0,
            title: text(row, "title") ?? "",
            url: text(row, "url") ?? "",
            sortOrder: Int(int(row, "sort_order"))
        )
    }

    private func titles(table: String) throws -> [String: String] {
        try requireVocabulary(table)
        var result: [String: String] = [:]
        for row in try query("SELECT id, title FROM \(table)") {
            guard let id = text(row, "id"), let title = text(row, "title") else { continue }
            result[id] = title
        }
        return result
    }

    private func upsertVocabulary(table: String, name: String, color: String) throws -> String {
        try requireVocabulary(table)
        let clean = normalizedName(name)
        if let row = try query("SELECT id FROM \(table) WHERE lower(title) = lower(?)", values: [.text(clean)]).first,
           let id = text(row, "id") { return id }
        let id = UUID().uuidString.lowercased()
        let order = (try query("SELECT COALESCE(MAX(sort_order), -1) AS next FROM \(table)").first
            .map { int($0, "next") } ?? -1) + 1
        try execute("INSERT INTO \(table)(id, title, color, sort_order) VALUES (?, ?, ?, ?)",
                    values: [.text(id), .text(clean), .text(color), .integer(order)])
        return id
    }

    private func requireVocabulary(_ table: String) throws {
        guard ["crm_tags", "crm_labels"].contains(table) else { throw RepositoryError.recordMissing }
    }

    private func normalizedName(_ raw: String) -> String {
        raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "#"))
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func orderedUnique(_ values: [String]) -> [String] {
        var seen = Set<String>()
        return values.filter { seen.insert($0).inserted }
    }

    private func decodeStrings(_ value: String?) -> [String] {
        guard let value, let data = value.data(using: .utf8) else { return [] }
        return (try? JSONDecoder().decode([String].self, from: data)) ?? []
    }

    private func encode(_ values: [String]) throws -> String {
        String(decoding: try JSONEncoder().encode(values), as: UTF8.self)
    }

    private func optionExists(table: String, id: String) throws -> Bool {
        guard ["crm_statuses", "crm_folders", "crm_tags", "crm_labels"].contains(table) else { return false }
        return try query("SELECT 1 FROM \(table) WHERE id = ?", values: [.text(id)]).isEmpty == false
    }

    // MARK: - SQLite

    private enum SQLValue {
        case text(String?)
        case integer(Int64)
        case real(Double?)
    }

    private func execute(_ sql: String, values: [SQLValue] = []) throws {
        _ = try query(sql, values: values)
    }

    private func query(_ sql: String, values: [SQLValue] = []) throws -> [SQLiteRow] {
        guard let database else { throw RepositoryError.openFailed }
        var statement: OpaquePointer?
        let prepareStatus = sql.withCString { sqlite3_prepare_v2(database, $0, -1, &statement, nil) }
        guard prepareStatus == SQLITE_OK, let statement else { throw sqliteError() }
        defer { sqlite3_finalize(statement) }
        for (offset, value) in values.enumerated() {
            let index = Int32(offset + 1)
            let result: Int32
            switch value {
            case .text(let value):
                if let value {
                    result = value.withCString { sqlite3_bind_text(statement, index, $0, -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self)) }
                } else { result = sqlite3_bind_null(statement, index) }
            case .integer(let value): result = sqlite3_bind_int64(statement, index, value)
            case .real(let value):
                if let value { result = sqlite3_bind_double(statement, index, value) }
                else { result = sqlite3_bind_null(statement, index) }
            }
            guard result == SQLITE_OK else { throw sqliteError() }
        }
        var columns: [String: Int] = [:]
        for index in 0..<sqlite3_column_count(statement) {
            guard let name = sqlite3_column_name(statement, index) else { continue }
            columns[String(cString: name)] = Int(index)
        }
        var resultRows: [SQLiteRow] = []
        while true {
            let step = sqlite3_step(statement)
            if step == SQLITE_DONE { break }
            guard step == SQLITE_ROW else { throw sqliteError() }
            let cells = (0..<sqlite3_column_count(statement)).map { index -> SQLiteRow.Cell in
                switch sqlite3_column_type(statement, index) {
                case SQLITE_INTEGER: return .integer(sqlite3_column_int64(statement, index))
                case SQLITE_FLOAT: return .real(sqlite3_column_double(statement, index))
                case SQLITE_TEXT:
                    guard let value = sqlite3_column_text(statement, index) else { return .null }
                    return .text(String(cString: value))
                default: return .null
                }
            }
            resultRows.append(SQLiteRow(cells: cells, columns: columns))
        }
        return resultRows
    }

    private func sqliteError() -> RepositoryError {
        let message = database.map { String(cString: sqlite3_errmsg($0)) } ?? "Database unavailable"
        return .queryFailed(message)
    }

    private func text(_ row: SQLiteRow, _ name: String) -> String? {
        if case .text(let value) = row.cell(name) { return value }
        return nil
    }

    private func int(_ row: SQLiteRow, _ name: String) -> Int64 {
        switch row.cell(name) {
        case .integer(let value): return value
        case .real(let value): return Int64(value)
        default: return 0
        }
    }

    private func real(_ row: SQLiteRow, _ name: String) -> Double? {
        switch row.cell(name) {
        case .real(let value): return value
        case .integer(let value): return Double(value)
        default: return nil
        }
    }

    enum RepositoryError: Error, LocalizedError {
        case openFailed
        case queryFailed(String)
        case recordMissing
        case invalidStatus
        case invalidFolder
        case invalidTag
        case invalidLabel
        case invalidVisibility
        case invalidPriority
        case emptyTask
        case emptyName
        case duplicateName
        case folderCycle
        case systemStatus
        case invalidProjectAccessMapping
        case projectAccessMappingConflict

        var errorDescription: String? {
            switch self {
            case .openFailed: "Не удалось открыть отдельную CRM базу MorganCRM Web."
            case .queryFailed(let message): "Ошибка CRM базы: \(message)"
            case .recordMissing: "CRM запись не найдена."
            case .invalidStatus: "Такого статуса нет."
            case .invalidFolder: "Такой папки нет."
            case .invalidTag: "Такой метки нет."
            case .invalidLabel: "Такого ярлыка нет."
            case .invalidVisibility: "Некорректное состояние CRM видимости."
            case .invalidPriority: "Некорректный приоритет."
            case .emptyTask: "Введите название задачи."
            case .emptyName: "Введите название."
            case .duplicateName: "Такое название уже занято."
            case .folderCycle: "Папку нельзя переместить внутрь самой себя."
            case .systemStatus: "Встроенный статус нельзя удалить — его можно переименовать или скрыть."
            case .invalidProjectAccessMapping: "Не удалось определить идентификатор доступа проекта."
            case .projectAccessMappingConflict: "Этот доступ проекта уже связан с другой записью."
            }
        }
    }
}
