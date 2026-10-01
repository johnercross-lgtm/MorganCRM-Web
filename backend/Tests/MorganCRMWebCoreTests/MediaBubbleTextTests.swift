import Foundation
import XCTest
@testable import MorganCRMWebCore

final class MediaBubbleTextTests: XCTestCase {
    private func photo(_ text: String) -> TelegramMessage {
        TelegramMessage(
            id: 123,
            chatID: 100,
            text: text,
            date: Date(timeIntervalSince1970: 1_800_000_000),
            isOutgoing: true,
            sendingState: .sent,
            replyToMessageID: nil,
            media: .photo(TelegramPhotoMedia(sizes: []))
        )
    }

    func testPhotoWithoutCaptionHasNoVisibleLabel() {
        XCTAssertEqual(MessageDTO(photo("Фото")).text, "")
    }

    func testPhotoCaptionAppearsWithoutGenericPrefix() {
        XCTAssertEqual(
            MessageDTO(photo("Фото: Привет!")).text,
            "Привет!"
        )
    }

    func testRealCaptionNamedPhotoIsPreserved() {
        XCTAssertEqual(MessageDTO(photo("Фото: Фото")).text, "Фото")
    }
}
