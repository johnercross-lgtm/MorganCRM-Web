import Foundation
import XCTest
@testable import MorganCRMWebCore

final class ChatMigrationTests: XCTestCase {
    private var directory: URL!

    override func setUpWithError() throws {
        directory = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("morgancrm-migration-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws { try? FileManager.default.removeItem(at: directory) }

    private func telegramChat(_ id: Int64, kind: TelegramChatKind) -> TelegramChat {
        TelegramChat(id: id, title: "AI(Salon)MyChatBot", username: nil, lastMessagePreview: "hi", lastMessageAt: Date(), unreadCount: 0,
                     positionOrder: 1, isPinned: false, isTelegramArchived: false, kind: kind, privateUserID: nil)
    }

    func testWorkMovesToTheSupergroupAndTheOldChatIsArchived() async throws {
        let repository = try CRMRepository(databaseURL: directory.appendingPathComponent("CRM.sqlite"))
        try await repository.initialize()
        _ = try await repository.syncTelegramChat(telegramChat(-100, kind: .basicGroup))
        _ = try await repository.syncTelegramChat(telegramChat(-1_000_000_000_100, kind: .supergroup))
        var input = CRMUpdateInput(); input.statusID = "in-progress"; input.note = "важный клиент"; input.priority = "high"
        _ = try await repository.updateChat(telegramID: -100, input: input)

        let moved = try await repository.migrateChat(from: -100, to: -1_000_000_000_100)
        XCTAssertTrue(moved)
        let new = try await repository.chat(telegramID: -1_000_000_000_100)
        XCTAssertEqual(new?.statusID, "in-progress")
        XCTAssertEqual(new?.noteText, "важный клиент")
        XCTAssertEqual(new?.priority, "high")
        XCTAssertEqual(new?.migratedFrom, "-100")
        let old = try await repository.chat(telegramID: -100)
        XCTAssertEqual(old?.isArchived, true)
        // Running it again changes nothing.
        let again = try await repository.migrateChat(from: -100, to: -1_000_000_000_100)
        XCTAssertFalse(again)
    }

    func testAChatAlreadyWorkedOnIsNotOverwritten() async throws {
        let repository = try CRMRepository(databaseURL: directory.appendingPathComponent("CRM.sqlite"))
        try await repository.initialize()
        _ = try await repository.syncTelegramChat(telegramChat(-200, kind: .basicGroup))
        _ = try await repository.syncTelegramChat(telegramChat(-1_000_000_000_200, kind: .supergroup))
        var oldInput = CRMUpdateInput(); oldInput.note = "старая"
        _ = try await repository.updateChat(telegramID: -200, input: oldInput)
        var newInput = CRMUpdateInput(); newInput.note = "новая"
        _ = try await repository.updateChat(telegramID: -1_000_000_000_200, input: newInput)

        _ = try await repository.migrateChat(from: -200, to: -1_000_000_000_200)
        let new = try await repository.chat(telegramID: -1_000_000_000_200)
        XCTAssertEqual(new?.noteText, "новая")
    }
}
