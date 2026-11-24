import Foundation
import XCTest
@testable import MorganCRMWebCore

/// Rules the CRM side of the workspace has to keep, checked against values
/// rather than against a running Telegram session.
final class CRMProjectionTests: XCTestCase {

    private func chat(
        _ id: Int64,
        visibility: CRMVisibility = .included,
        status: String = "in-progress",
        folders: [String] = [],
        tags: [String] = [],
        labels: [String] = [],
        unread: Int = 0,
        archived: Bool = false,
        priority: String = "none",
        nextActionDueAt: Date? = nil,
        note: String = "",
        notePinned: Bool = false,
        focusPinned: Bool = false,
        lastMessageAt: Date? = nil
    ) -> CRMChatRecord {
        CRMChatRecord(
            telegramID: id, title: "Чат \(id)", username: nil, preview: "", lastMessageAt: lastMessageAt,
            unreadCount: unread, kind: "privateChat", visibility: visibility.rawValue,
            visibilitySource: "default", statusID: status, projectID: folders.first,
            projectTitle: nil, additionalProjectIDs: Array(folders.dropFirst()), priority: priority,
            isArchived: archived, noteText: note, nextAction: "", nextActionDueAt: nextActionDueAt,
            tariffName: nil, tariffPrice: nil, tariffPeriod: nil, tagIDs: tags, labelIDs: labels,
            tagNames: [], labelNames: [], isFocusPinned: focusPinned, focusPinnedAt: focusPinned ? Date() : nil,
            isNoteFocusPinned: notePinned, noteFocusPinnedAt: notePinned ? Date() : nil,
            noteUpdatedAt: nil, detectedProjectName: nil
        )
    }

    func testFocusListsNextActionsOfWorkingClientsByDueDate() {
        var dated = chat(1, nextActionDueAt: Date(timeIntervalSince1970: 2_000))
        dated.nextAction = "Отправить счёт"
        var sooner = chat(2, nextActionDueAt: Date(timeIntervalSince1970: 1_000))
        sooner.nextAction = "Позвонить"
        var undated = chat(3)
        undated.nextAction = "Уточнить ТЗ"
        var empty = chat(4)
        empty.nextAction = "   "
        var archived = chat(5, archived: true)
        archived.nextAction = "Не показывать"
        var excluded = chat(6, visibility: .excluded)
        excluded.nextAction = "Не показывать"

        let list = FocusNextActionDTO.list(from: [undated, dated, empty, archived, excluded, sooner])
        XCTAssertEqual(list.map(\.chatID), ["2", "1", "3"])
        XCTAssertEqual(list.first?.text, "Позвонить")
    }

    private let roles = [
        "needs-action": "needsAction", "in-progress": "inProgress",
        "waiting-client": "waiting", "done": "done", "archived": "archived"
    ]

    func testWorkingListHoldsOnlyIncludedUnarchivedChats() {
        let source = [
            chat(1),
            chat(2, visibility: .undecided),
            chat(3, visibility: .excluded),
            chat(4, archived: true)
        ]
        let working = CRMProjection.chats(in: .allChats, from: source, statusRoles: roles).map(\.telegramID)
        XCTAssertEqual(working, [1], "Рабочий список — это CRM, а не весь Telegram аккаунт.")

        XCTAssertEqual(CRMProjection.chats(in: .unsorted, from: source, statusRoles: roles).map(\.telegramID), [2])
        XCTAssertEqual(CRMProjection.chats(in: .excluded, from: source, statusRoles: roles).map(\.telegramID), [3])
        XCTAssertEqual(CRMProjection.chats(in: .crm, from: source, statusRoles: roles).map(\.telegramID), [1, 4])
    }

    func testArchiveLaneFollowsStatusRoleNotStatusTitle() {
        let source = [chat(1, status: "done"), chat(2, status: "archived"), chat(3, status: "in-progress")]
        let archived = CRMProjection.chats(in: .archive, from: source, statusRoles: roles).map(\.telegramID)
        XCTAssertEqual(archived, [1, 2])
    }

    func testWaitingLaneUsesRoleSoRenamingAStatusChangesNothing() {
        let renamed = ["waiting-client": "waiting"]
        let source = [chat(1, status: "waiting-client"), chat(2, status: "in-progress")]
        XCTAssertEqual(CRMProjection.chats(in: .waiting, from: source, statusRoles: renamed).map(\.telegramID), [1])
    }

    func testFolderLaneIncludesAdditionalFolders() {
        let source = [chat(1, folders: ["a"]), chat(2, folders: ["b", "a"]), chat(3, folders: ["c"])]
        XCTAssertEqual(CRMProjection.chats(in: .folder("a"), from: source, statusRoles: roles).map(\.telegramID), [1, 2])
    }

    func testStatusTagAndLabelLanesFilterTheWorkingList() {
        let source = [
            chat(1, status: "needs-action", tags: ["t1"], labels: ["l1"]),
            chat(2, status: "in-progress", tags: ["t2"]),
            chat(3, visibility: .excluded, tags: ["t1"])
        ]
        XCTAssertEqual(CRMProjection.chats(in: .status("needs-action"), from: source, statusRoles: roles).map(\.telegramID), [1])
        XCTAssertEqual(CRMProjection.chats(in: .tag("t1"), from: source, statusRoles: roles).map(\.telegramID), [1],
                       "Исключённый чат не возвращается через метку.")
        XCTAssertEqual(CRMProjection.chats(in: .label("l1"), from: source, statusRoles: roles).map(\.telegramID), [1])
    }

    func testUnknownLaneFallsBackToTheWorkingList() {
        XCTAssertEqual(CRMLane.parse("что-то-новое"), .allChats)
        XCTAssertEqual(CRMLane.parse("folder:"), .allChats)
        XCTAssertEqual(CRMLane.parse("folder:abc"), .folder("abc"))
        XCTAssertEqual(CRMLane.parse(nil), .allChats)
    }

    func testUnreadRollsUpThroughTheFolderTreeAndCountsEachChatOnce() {
        let folders = [
            CRMFolderRecord(id: "root", title: "Клиенты", color: "blue", sortOrder: 0, parentID: nil,
                            isArchived: false, isFocusPinned: false, focusPinnedAt: nil, statusIDs: []),
            CRMFolderRecord(id: "child", title: "Договоры", color: "blue", sortOrder: 0, parentID: "root",
                            isArchived: false, isFocusPinned: false, focusPinnedAt: nil, statusIDs: [])
        ]
        // Filed in both the parent and its own subfolder: still one chat.
        let counts = CRMProjection.counts(chats: [chat(1, folders: ["child", "root"], unread: 4)],
                                          folders: folders, statusRoles: roles)
        XCTAssertEqual(counts.unreadByFolder["child"], 4)
        XCTAssertEqual(counts.unreadByFolder["root"], 4)
        XCTAssertEqual(counts.chatsByFolder["root"], 1)
        XCTAssertEqual(counts.totalUnread, 4)
    }

    func testFolderCycleIsRefused() {
        let folders = [
            CRMFolderRecord(id: "a", title: "A", color: "blue", sortOrder: 0, parentID: nil, isArchived: false,
                            isFocusPinned: false, focusPinnedAt: nil, statusIDs: []),
            CRMFolderRecord(id: "b", title: "B", color: "blue", sortOrder: 0, parentID: "a", isArchived: false,
                            isFocusPinned: false, focusPinnedAt: nil, statusIDs: [])
        ]
        XCTAssertTrue(CRMProjection.isDescendant("b", of: "a", in: folders))
        XCTAssertFalse(CRMProjection.isDescendant("a", of: "b", in: folders))
    }

    func testFolderWithoutAShortlistOffersEveryVisibleStatus() {
        let statuses = [
            CRMStatusRecord(id: "a", title: "A", color: "gray", sortOrder: 0, role: "custom", isSystem: false, isHidden: false),
            CRMStatusRecord(id: "b", title: "B", color: "gray", sortOrder: 1, role: "custom", isSystem: false, isHidden: true),
            CRMStatusRecord(id: "c", title: "C", color: "gray", sortOrder: 2, role: "custom", isSystem: false, isHidden: false)
        ]
        let open = CRMFolderRecord(id: "f", title: "F", color: "blue", sortOrder: 0, parentID: nil, isArchived: false,
                                   isFocusPinned: false, focusPinnedAt: nil, statusIDs: [])
        XCTAssertEqual(CRMProjection.statuses(forFolder: open, in: statuses).map(\.id), ["a", "c"])

        let shortlisted = CRMFolderRecord(id: "f", title: "F", color: "blue", sortOrder: 0, parentID: nil, isArchived: false,
                                          isFocusPinned: false, focusPinnedAt: nil, statusIDs: ["c"])
        XCTAssertEqual(CRMProjection.statuses(forFolder: shortlisted, in: statuses).map(\.id), ["c"])
    }

    func testSearchMatchesTitleAndLeavesAnEmptyQueryAlone() {
        var named = chat(1)
        named.title = "Клиника Life"
        let source = [named, chat(2)]
        XCTAssertEqual(CRMProjection.search("клиника", in: source).map(\.telegramID), [1])
        XCTAssertEqual(CRMProjection.search("   ", in: source).count, 2)
    }

    // MARK: - Focus

    func testFocusRanksOverdueWorkAboveMerelyHighPriority() {
        let now = Date()
        let yesterday = now.addingTimeInterval(-36 * 3_600)
        let source = [
            chat(1, priority: "high"),
            chat(2, nextActionDueAt: yesterday)
        ]
        let snapshot = CRMFocusPlanner.build(chats: source, folders: [], tasks: [], now: now)
        XCTAssertEqual(snapshot.attention.first?.chatID, 2)
        XCTAssertEqual(snapshot.attention.first?.kinds.first, .overdueNextAction)
        XCTAssertEqual(snapshot.attention.count, 2)
    }

    func testFocusShowsOnlyPinnedNonEmptyNotes() {
        let source = [
            chat(1, note: "Важное", notePinned: true),
            chat(2, note: "   ", notePinned: true),
            chat(3, note: "Не закреплено")
        ]
        let snapshot = CRMFocusPlanner.build(chats: source, folders: [], tasks: [])
        XCTAssertEqual(snapshot.notes.map(\.chatID), [1])
    }

    func testFocusPinsCoverChatsAndFolders() {
        let folders = [CRMFolderRecord(id: "f", title: "WIA", color: "blue", sortOrder: 0, parentID: nil,
                                       isArchived: false, isFocusPinned: true, focusPinnedAt: Date(), statusIDs: [])]
        let snapshot = CRMFocusPlanner.build(chats: [chat(1, focusPinned: true)], folders: folders, tasks: [])
        XCTAssertEqual(Set(snapshot.pins.map(\.kind)), [.chat, .folder])
    }

    func testFocusIgnoresExcludedAndArchivedChats() {
        let now = Date()
        let source = [
            chat(1, visibility: .excluded, priority: "critical", lastMessageAt: now),
            chat(2, archived: true, priority: "critical", lastMessageAt: now),
            chat(3, priority: "critical", lastMessageAt: now)
        ]
        let snapshot = CRMFocusPlanner.build(chats: source, folders: [], tasks: [], now: now)
        XCTAssertEqual(snapshot.attention.map(\.chatID), [3])
        XCTAssertEqual(snapshot.todayChats.map(\.telegramID), [3])
    }

    func testAStandaloneOverdueTaskStillAsksForAttention() {
        let now = Date()
        let task = CRMTaskRecord(id: "t", title: "Позвонить", dueDate: now.addingTimeInterval(-3_600 * 30),
                                 isCompleted: false, telegramChatID: nil, sortOrder: 0)
        let snapshot = CRMFocusPlanner.build(chats: [], folders: [], tasks: [task], now: now)
        XCTAssertEqual(snapshot.attention.map(\.title), ["Позвонить"])
        XCTAssertEqual(snapshot.attention.first?.kinds, [.overdueTask])
    }
}

/// The store itself, exercised against a real temporary SQLite file so the
/// migration, the cascades and the persistence are the ones that ship.
final class CRMRepositoryTests: XCTestCase {
    private var directory: URL!

    private func makeRepository() async throws -> CRMRepository {
        let repository = try CRMRepository(databaseURL: directory.appendingPathComponent("CRM.sqlite"))
        try await repository.initialize()
        return repository
    }

    override func setUpWithError() throws {
        directory = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("morgancrm-tests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: directory)
    }

    private func telegramChat(_ id: Int64, title: String = "Клиент", kind: TelegramChatKind = .privateChat) -> TelegramChat {
        TelegramChat(id: id, title: title, username: nil, lastMessagePreview: "привет",
                     lastMessageAt: Date(), unreadCount: 2, positionOrder: 1, isPinned: false,
                     isTelegramArchived: false, kind: kind, privateUserID: id)
    }

    func testAChannelArrivesExcludedAndAPrivateChatArrivesUndecided() async throws {
        let repository = try await makeRepository()
        let channel = try await repository.syncTelegramChat(telegramChat(1, title: "Новости", kind: .channel))
        let person = try await repository.syncTelegramChat(telegramChat(2))
        XCTAssertEqual(channel.visibility, CRMVisibility.excluded.rawValue)
        XCTAssertEqual(person.visibility, CRMVisibility.undecided.rawValue)
    }

    func testTheMyChatBotTitleRuleIncludesAWorkingChatAutomatically() async throws {
        let repository = try await makeRepository()
        let record = try await repository.syncTelegramChat(telegramChat(3, title: "AI(Palmy)MyChatBot", kind: .supergroup))
        XCTAssertEqual(record.visibility, CRMVisibility.included.rawValue)
        XCTAssertEqual(record.visibilitySource, CRMVisibilitySource.automatic.rawValue)
        XCTAssertEqual(record.detectedProjectName, "Palmy")
    }

    func testMCPFieldIsSavedPerChatAndSurvivesOtherEdits() async throws {
        let repository = try await makeRepository()
        _ = try await repository.syncTelegramChat(telegramChat(21, title: "AI(Palmy)MyChatBot", kind: .supergroup))
        let saved = try await repository.updateChat(telegramID: 21, input: CRMUpdateInput(mcp: "palmy-bridge"))
        XCTAssertEqual(saved.mcp, "palmy-bridge")
        let after = try await repository.updateChat(telegramID: 21, input: CRMUpdateInput(tariffName: "Pro"))
        XCTAssertEqual(after.mcp, "palmy-bridge", "A patch without the field leaves it alone.")
    }

    func testAgentProjectLinkIsSavedPerChat() async throws {
        let repository = try await makeRepository()
        _ = try await repository.syncTelegramChat(telegramChat(22, title: "AI(Palmy)MyChatBot", kind: .supergroup))
        let linked = try await repository.updateChat(telegramID: 22, input: CRMUpdateInput(agentProject: "Palmy"))
        XCTAssertEqual(linked.agentProject, "Palmy")
        let after = try await repository.updateChat(telegramID: 22, input: CRMUpdateInput(mcp: "x"))
        XCTAssertEqual(after.agentProject, "Palmy")
        let cleared = try await repository.updateChat(telegramID: 22, input: CRMUpdateInput(agentProject: ""))
        XCTAssertEqual(cleared.agentProject, "")
    }

    func testRenamingAProjectFolderMovesEveryClientThatPointedAtIt() async throws {
        let repository = try await makeRepository()
        _ = try await repository.syncTelegramChat(telegramChat(23, title: "A", kind: .supergroup))
        _ = try await repository.syncTelegramChat(telegramChat(24, title: "B", kind: .supergroup))
        _ = try await repository.syncTelegramChat(telegramChat(25, title: "C", kind: .supergroup))
        _ = try await repository.updateChat(telegramID: 23, input: CRMUpdateInput(agentProject: "Palmy"))
        _ = try await repository.updateChat(telegramID: 24, input: CRMUpdateInput(agentProject: "Palmy"))
        _ = try await repository.updateChat(telegramID: 25, input: CRMUpdateInput(agentProject: "Other"))
        try await repository.renameAgentProject(from: "Palmy", to: "AI (Palmy) MyChatBot")
        let moved = try await repository.updateChat(telegramID: 23, input: CRMUpdateInput())
        let other = try await repository.updateChat(telegramID: 25, input: CRMUpdateInput())
        XCTAssertEqual(moved.agentProject, "AI (Palmy) MyChatBot")
        XCTAssertEqual(other.agentProject, "Other")
    }

    func testAManualExclusionOutranksTheTitleRule() async throws {
        let repository = try await makeRepository()
        let chat = telegramChat(4, title: "AI(Palmy)MyChatBot", kind: .supergroup)
        _ = try await repository.syncTelegramChat(chat)
        _ = try await repository.setVisibility(CRMVisibility.excluded.rawValue, telegramIDs: [4])
        let afterResync = try await repository.syncTelegramChat(chat)
        XCTAssertEqual(afterResync.visibility, CRMVisibility.excluded.rawValue,
                       "Ручное решение пользователя не отменяется автоматикой.")
    }

    func testIncludingAChatIsRememberedAcrossAReopen() async throws {
        let repository = try await makeRepository()
        _ = try await repository.syncTelegramChat(telegramChat(5))
        _ = try await repository.setVisibility(CRMVisibility.included.rawValue, telegramIDs: [5])

        let reopened = try await makeRepository()
        let record = try await reopened.chat(telegramID: 5)
        XCTAssertEqual(record?.visibility, CRMVisibility.included.rawValue)
        XCTAssertEqual(record?.visibilitySource, CRMVisibilitySource.manual.rawValue)
    }

    func testNestedFoldersAreCreatedMovedAndDeletedWithoutLosingChats() async throws {
        let repository = try await makeRepository()
        _ = try await repository.syncTelegramChat(telegramChat(6))
        let parent = try await repository.createFolder(title: "Клиенты", parentID: nil, color: "blue")
        let child = try await repository.createFolder(title: "Договоры", parentID: parent.id, color: nil)
        // Two subfolders may share a name under different parents.
        let other = try await repository.createFolder(title: "Партнёры", parentID: nil, color: nil)
        _ = try await repository.createFolder(title: "Договоры", parentID: other.id, color: nil)

        _ = try await repository.updateChat(telegramID: 6, input: CRMUpdateInput(projectID: child.id))
        let filed = try await repository.chat(telegramID: 6)
        XCTAssertEqual(filed?.projectID, child.id)

        try await repository.deleteFolder(id: parent.id)
        let folders = try await repository.folders()
        XCTAssertNil(folders.first { $0.id == parent.id })
        XCTAssertNil(folders.first { $0.id == child.id }?.parentID, "Подпапка поднимается к родителю удалённой папки.")
        let survivor = try await repository.chat(telegramID: 6)
        XCTAssertNotNil(survivor, "Удаление папки никогда не удаляет чат.")
    }

    func testAFolderCannotBecomeItsOwnAncestor() async throws {
        let repository = try await makeRepository()
        let parent = try await repository.createFolder(title: "A", parentID: nil, color: nil)
        let child = try await repository.createFolder(title: "B", parentID: parent.id, color: nil)
        do {
            _ = try await repository.updateFolder(id: parent.id, title: nil, color: nil,
                                                  parentID: .some(child.id), isFocusPinned: nil, statusIDs: nil)
            XCTFail("Перемещение папки внутрь своего потомка должно быть отклонено.")
        } catch {
            XCTAssertTrue(error is CRMRepository.RepositoryError)
        }
    }

    func testMovingAChatToAPrimaryFolderDropsItFromTheExtraOnes() async throws {
        let repository = try await makeRepository()
        _ = try await repository.syncTelegramChat(telegramChat(7))
        let first = try await repository.createFolder(title: "Первая", parentID: nil, color: nil)
        let second = try await repository.createFolder(title: "Вторая", parentID: nil, color: nil)
        _ = try await repository.updateChat(telegramID: 7, input: CRMUpdateInput(additionalProjectIDs: [first.id, second.id]))
        let moved = try await repository.updateChat(telegramID: 7, input: CRMUpdateInput(projectID: second.id))
        XCTAssertEqual(moved.projectID, second.id)
        XCTAssertEqual(moved.additionalProjectIDs, [first.id])
        XCTAssertEqual(moved.folderIDs, [second.id, first.id])
    }

    func testDeletingAStatusMovesItsChatsOntoTheReplacement() async throws {
        let repository = try await makeRepository()
        _ = try await repository.syncTelegramChat(telegramChat(8))
        let status = try await repository.createStatus(title: "Смета", color: "teal")
        _ = try await repository.updateChat(telegramID: 8, input: CRMUpdateInput(statusID: status.id))
        try await repository.deleteStatus(id: status.id, replacementID: "in-progress")
        let reassigned = try await repository.chat(telegramID: 8)
        XCTAssertEqual(reassigned?.statusID, "in-progress")
    }

    func testASeededStatusCanBeRenamedButNotDeleted() async throws {
        let repository = try await makeRepository()
        let renamed = try await repository.updateStatus(id: "done", title: "Закрыто", color: nil, isHidden: nil)
        XCTAssertEqual(renamed.title, "Закрыто")
        XCTAssertEqual(renamed.role, "done", "Роль статуса не меняется от переименования.")
        do {
            try await repository.deleteStatus(id: "done", replacementID: nil)
            XCTFail("Встроенный статус не должен удаляться.")
        } catch {
            XCTAssertTrue(error is CRMRepository.RepositoryError)
        }
    }

    func testTagsAttachByIdentifierAndSurviveARename() async throws {
        let repository = try await makeRepository()
        _ = try await repository.syncTelegramChat(telegramChat(9))
        let tag = try await repository.createVocabulary(table: "crm_tags", title: "Лид 2026", color: "red")
        _ = try await repository.updateChat(telegramID: 9, input: CRMUpdateInput(tagIDs: [tag.id]))
        try await repository.updateVocabulary(table: "crm_tags", id: tag.id, title: "Тёплый лид", color: nil)
        let record = try await repository.chat(telegramID: 9)
        XCTAssertEqual(record?.tagIDs, [tag.id])
        XCTAssertEqual(record?.tagNames, ["Тёплый лид"])
    }

    func testDeletingALabelDetachesItFromEveryChat() async throws {
        let repository = try await makeRepository()
        _ = try await repository.syncTelegramChat(telegramChat(10))
        let label = try await repository.createVocabulary(table: "crm_labels", title: "VIP", color: "purple")
        _ = try await repository.updateChat(telegramID: 10, input: CRMUpdateInput(labelIDs: [label.id]))
        try await repository.deleteVocabulary(table: "crm_labels", id: label.id)
        let detached = try await repository.chat(telegramID: 10)
        XCTAssertEqual(detached?.labelIDs, [])
    }

    func testCRMValuesSurviveATelegramResyncAndARestart() async throws {
        let repository = try await makeRepository()
        _ = try await repository.syncTelegramChat(telegramChat(11))
        let folder = try await repository.createFolder(title: "Home Fort", parentID: nil, color: nil)
        _ = try await repository.updateChat(telegramID: 11, input: CRMUpdateInput(
            statusID: "waiting-client", projectID: folder.id, visibility: "included",
            priority: "high", note: "Ждёт договор", nextAction: "Отправить счёт", isFocusPinned: true
        ))
        // A Telegram update carrying only transport fields must not touch them.
        var updated = telegramChat(11, title: "Клиент переименован")
        updated.unreadCount = 9
        _ = try await repository.syncTelegramChat(updated)

        let reopened = try await makeRepository()
        let record = try await reopened.chat(telegramID: 11)
        XCTAssertEqual(record?.title, "Клиент переименован")
        XCTAssertEqual(record?.unreadCount, 9)
        XCTAssertEqual(record?.statusID, "waiting-client")
        XCTAssertEqual(record?.projectID, folder.id)
        XCTAssertEqual(record?.priority, "high")
        XCTAssertEqual(record?.noteText, "Ждёт договор")
        XCTAssertEqual(record?.nextAction, "Отправить счёт")
        XCTAssertEqual(record?.isFocusPinned, true)
    }

    func testEmptyingANoteUnpinsItFromFocus() async throws {
        let repository = try await makeRepository()
        _ = try await repository.syncTelegramChat(telegramChat(12))
        _ = try await repository.updateChat(telegramID: 12, input: CRMUpdateInput(note: "Важно", isNoteFocusPinned: true))
        let cleared = try await repository.updateChat(telegramID: 12, input: CRMUpdateInput(note: "   "))
        XCTAssertFalse(cleared.isNoteFocusPinned)
    }

    func testTasksBelongToAChatAndCanBeCompletedAndRemoved() async throws {
        let repository = try await makeRepository()
        _ = try await repository.syncTelegramChat(telegramChat(13))
        let task = try await repository.createTask(telegramID: 13, title: "Выставить счёт", dueDate: Date())
        let created = try await repository.tasks(telegramID: 13)
        XCTAssertEqual(created.count, 1)
        let toggled = try await repository.toggleTask(id: task.id)
        XCTAssertTrue(toggled.isCompleted)
        let open = try await repository.allOpenTasks()
        XCTAssertTrue(open.isEmpty)
        try await repository.deleteTask(id: task.id)
        let remaining = try await repository.tasks(telegramID: 13)
        XCTAssertTrue(remaining.isEmpty)
    }
    func testTaskPanelFieldsPersistAndUpdate() async throws {
        let repository = try await makeRepository()
        _ = try await repository.syncTelegramChat(telegramChat(14))
        let due = Date(timeIntervalSince1970: 1_800_000_000)
        let task = try await repository.createTask(
            telegramID: 14, title: "Созвон по КП", dueDate: due,
            hasExplicitTime: true, note: "  взять цифры  ", priority: .high
        )
        XCTAssertTrue(task.hasExplicitTime)
        XCTAssertEqual(task.note, "взять цифры")
        XCTAssertEqual(task.priority, .high)
        XCTAssertNotNil(task.createdAt)
        XCTAssertNil(task.completedAt)

        let edited = try await repository.updateTask(
            id: task.id, title: nil, dueDate: nil, clearDueDate: nil,
            hasExplicitTime: false, note: "", priority: .low
        )
        XCTAssertFalse(edited.hasExplicitTime)
        XCTAssertEqual(edited.note, "")
        XCTAssertEqual(edited.priority, .low)
        XCTAssertEqual(edited.dueDate, due, "Fields left out of the patch stay as they were.")

        let done = try await repository.toggleTask(id: task.id)
        XCTAssertNotNil(done.completedAt)
        let reopened = try await repository.toggleTask(id: task.id)
        XCTAssertNil(reopened.completedAt)

        let undated = try await repository.updateTask(
            id: task.id, title: nil, dueDate: nil, clearDueDate: true, hasExplicitTime: true
        )
        XCTAssertNil(undated.dueDate)
        XCTAssertFalse(undated.hasExplicitTime, "A task without a deadline has no time of day either.")
    }

    func testOldStyleTaskKeepsDefaultsForNewFields() async throws {
        let repository = try await makeRepository()
        _ = try await repository.syncTelegramChat(telegramChat(15))
        let task = try await repository.createTask(telegramID: 15, title: "Старая задача", dueDate: nil)
        XCTAssertEqual(task.priority, .none)
        XCTAssertEqual(task.note, "")
        XCTAssertFalse(task.hasExplicitTime)
    }
}
