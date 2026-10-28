import XCTest
@testable import MorganCRMWebCore

final class DomainParityTests: XCTestCase {
    func testHistoryMergeDeduplicatesAndSortsByDateThenID() {
        var history = ChatHistory()
        let firstPage = [message(id: 41, second: 4), message(id: 49, second: 9)]
        XCTAssertTrue(history.prependOlder(firstPage))

        let overlappingPage = [
            message(id: 32, second: -2),
            message(id: 41, second: 4, text: "обновлено"),
            message(id: 25, second: -2)
        ]
        XCTAssertTrue(history.prependOlder(overlappingPage))

        XCTAssertEqual(history.messages.map(\.id), [25, 32, 41, 49])
        XCTAssertEqual(history.messages.first(where: { $0.id == 41 })?.text, "обновлено")
        XCTAssertEqual(history.oldestLoadedMessageID, 25)
        XCTAssertEqual(history.newestLoadedMessageID, 49)
    }

    func testHistoryDoesNotInferMissingMessagesFromNumericIDGaps() {
        var history = ChatHistory()
        XCTAssertTrue(history.prependOlder([message(id: 17, second: 0), message(id: 9_001, second: 1)]))

        XCTAssertEqual(history.count, 2)
        XCTAssertTrue(history.hasMoreOlder)
        XCTAssertEqual(history.newestLoadedMessageID, 9_001)
    }

    func testHistoryWindowRemainsBoundedAndKeepsNewerPagination() {
        var history = ChatHistory()
        let page = (1...510).map { message(id: Int64($0), second: $0) }
        XCTAssertTrue(history.prependOlder(page))

        XCTAssertEqual(history.count, ChatHistory.maxWindow)
        XCTAssertTrue(history.hasMoreNewer)
        XCTAssertEqual(history.oldestLoadedMessageID, 1)
        XCTAssertEqual(history.newestLoadedMessageID, 500)
    }

    func testInitialHistoryPlannerFillsOneHundredMessagesWithoutEndingOlderPagination() {
        XCTAssertEqual(ChatHistory.initialPageSize, 100)
        XCTAssertEqual(
            InitialHistoryPlanner.next(loaded: 100, pageWasEmpty: false, requestedCursor: 500, nextCursor: 400, requestsMade: 1),
            .finished(reachedEnd: false)
        )
    }

    func testInitialHistoryPlannerStopsOnlyOnAnEmptyNetworkPage() {
        XCTAssertEqual(
            InitialHistoryPlanner.next(loaded: 23, pageWasEmpty: true, requestedCursor: 500, nextCursor: nil, requestsMade: 2),
            .finished(reachedEnd: true)
        )
        XCTAssertEqual(
            InitialHistoryPlanner.next(loaded: 23, pageWasEmpty: false, requestedCursor: 500, nextCursor: 400, requestsMade: 2),
            .requestNext(cursor: 400)
        )
    }

    func testShortHistoryPageKeepsPaginationOpenWhenItsCursorMoves() {
        XCTAssertTrue(HistoryPaginationPlanner.hasMore(pageWasEmpty: false, cursorMoved: true))
        XCTAssertFalse(HistoryPaginationPlanner.hasMore(pageWasEmpty: true, cursorMoved: true))
        XCTAssertFalse(HistoryPaginationPlanner.hasMore(pageWasEmpty: false, cursorMoved: false))
    }

    func testMessageMappingPreservesReplyTextAndOutgoingState() throws {
        let raw: [String: Any] = [
            "@type": "message",
            "id": 581,
            "chat_id": 72,
            "date": 1_800_000_000,
            "is_outgoing": true,
            "reply_to": ["@type": "messageReplyToMessage", "message_id": 570, "chat_id": 72],
            "content": [
                "@type": "messageText",
                "text": ["@type": "formattedText", "text": "Привет", "entities": []]
            ]
        ]

        let mapped = try XCTUnwrap(TelegramMessage.fromSendResponse(raw))
        XCTAssertEqual(mapped.chatID, 72)
        XCTAssertEqual(mapped.id, 581)
        XCTAssertEqual(mapped.text, "Привет")
        XCTAssertEqual(mapped.replyToMessageID, 570)
        XCTAssertTrue(mapped.isOutgoing)
        XCTAssertEqual(mapped.sendingState, .sent)
    }

    func testMessageMappingFlattensRichMessageParagraphsAndLists() throws {
        let raw: [String: Any] = [
            "@type": "message",
            "id": 582,
            "chat_id": 72,
            "date": 1_800_000_001,
            "is_outgoing": false,
            "content": [
                "@type": "messageRichMessage",
                "message": [
                    "@type": "richMessage",
                    "blocks": [
                        ["@type": "pageBlockParagraph", "text": ["@type": "richTextPlain", "text": "Привіт"]],
                        [
                            "@type": "pageBlockList",
                            "items": [[
                                "@type": "pageBlockListItem",
                                "label": "•",
                                "blocks": [["@type": "pageBlockParagraph", "text": ["@type": "richTextBold", "text": ["@type": "richTextPlain", "text": "Перевірили"]]]]
                            ]]
                        ]
                    ]
                ]
            ]
        ]

        let mapped = try XCTUnwrap(TelegramMessage.fromMessageObject(raw))
        XCTAssertEqual(mapped.text, "Привіт\n\n•\nПеревірили")
        XCTAssertTrue(mapped.entities.isEmpty)
    }

    func testCRMVisibilityDefaultsAndMyChatBotRuleMatchNativeSemantics() {
        XCTAssertEqual(TelegramChatKind.privateChat.defaultVisibility, .undecided)
        XCTAssertEqual(TelegramChatKind.channel.defaultVisibility, .excluded)
        XCTAssertEqual(MyChatBotRule.projectName(fromTitle: "AI(Home Fort)MyChatBot"), "Home Fort")
        XCTAssertNil(MyChatBotRule.projectName(fromTitle: "AI()MyChatBot"))
        XCTAssertTrue(CRMVisibilitySource.manual.outranksAutomation)
        XCTAssertFalse(CRMVisibilitySource.automatic.outranksAutomation)
    }

    private func message(id: Int64, second: Int, text: String? = nil) -> TelegramMessage {
        TelegramMessage(
            id: id,
            chatID: 100,
            text: text ?? "message-\(id)",
            date: Date(timeIntervalSince1970: TimeInterval(second)),
            isOutgoing: false,
            sendingState: .sent,
            replyToMessageID: nil
        )
    }
}
