import Foundation
import XCTest
@testable import MorganCRMWebCore

final class SendRaceRegressionTests: XCTestCase {
    private func message(
        _ id: Int64,
        _ state: TelegramSendingState,
        second: TimeInterval = 0
    ) -> TelegramMessage {
        TelegramMessage(
            id: id,
            chatID: 100,
            text: "Проверка отправки",
            date: Date(timeIntervalSince1970: 1_800_000_000 + second),
            isOutgoing: true,
            sendingState: state,
            replyToMessageID: nil
        )
    }

    func testLateTemporaryMessageDoesNotReturn() {
        var history = ChatHistory()
        let temporary = message(-123, .sending)
        let final = message(456, .sent)

        history.upsert(temporary)
        history.replace(id: -123, with: final)

        XCTAssertFalse(history.upsert(temporary))
        XCTAssertEqual(history.messages.map(\.id), [456])
    }

    func testConfirmationBeforeTemporaryMessage() {
        var history = ChatHistory()
        let temporary = message(-123, .sending)
        let final = message(456, .sent)

        XCTAssertTrue(history.replace(id: -123, with: final))
        XCTAssertFalse(history.upsert(temporary))
        XCTAssertEqual(history.messages.map(\.id), [456])
    }

    func testFailedSendReplacesTemporaryMessage() {
        var history = ChatHistory()
        history.upsert(message(-123, .sending))

        XCTAssertTrue(history.replace(id: -123, with: message(-124, .failed("PEER_FLOOD"))))
        XCTAssertFalse(history.upsert(message(-123, .sending)))
        XCTAssertEqual(history.messages.map(\.id), [-124])
    }

    func testStaleHistoryPageDoesNotRestoreFinalizedTemporaryMessage() {
        var history = ChatHistory()
        history.appendNewer([message(10, .sent, second: -60)])
        history.upsert(message(-123, .sending))
        history.replace(id: -123, with: message(456, .sent))

        history.prependOlder([message(9, .sent, second: -120), message(-123, .sending)])
        XCTAssertEqual(history.messages.map(\.id), [9, 10, 456])
        XCTAssertTrue(history.isFinalizedTemporaryID(-123))
        XCTAssertFalse(history.isFinalizedTemporaryID(456))
    }

    func testConfirmationWhenFinalMessageIsAlreadyInWindow() {
        var history = ChatHistory()
        history.upsert(message(-123, .sending))
        history.upsert(message(456, .sent))

        XCTAssertTrue(history.replace(id: -123, with: message(456, .sent)))
        XCTAssertEqual(history.messages.map(\.id), [456])
    }

    func testIdenticalTextSendsStaySeparateMessages() {
        var history = ChatHistory()
        history.upsert(message(-1, .sending))
        history.upsert(message(-2, .sending))

        history.replace(id: -2, with: message(502, .sent))
        history.replace(id: -1, with: message(501, .sent))
        XCTAssertFalse(history.upsert(message(-1, .sending)))
        // `replace` keeps each row where it was; the browser orders the page.
        XCTAssertEqual(history.messages.count, 2)
        XCTAssertEqual(Set(history.messages.map(\.id)), [501, 502])
    }
}
