import Foundation
import XCTest
@testable import MorganCRMWebCore

final class AlbumSendRequestTests: XCTestCase {

    func testAlbumAcceptsPhotosAndVideos() {
        XCTAssertTrue(AlbumSendRequest.accepts([
            "image/jpeg",
            "image/png",
            "video/mp4"
        ]))
    }

    func testAlbumRejectsUnsupportedFilesAndCounts() {
        XCTAssertFalse(AlbumSendRequest.accepts(["image/jpeg"]))
        XCTAssertFalse(AlbumSendRequest.accepts([
            "image/jpeg", "application/pdf"
        ]))
        XCTAssertFalse(AlbumSendRequest.accepts(
            Array(repeating: "image/jpeg", count: 11)
        ))
    }

    func testTDLibRequestContainsAlbumAndReply() {
        let contents: [[String: Any]] = [
            ["@type": "inputMessagePhoto"],
            ["@type": "inputMessagePhoto"]
        ]

        let request = AlbumSendRequest.make(
            chatID: 100,
            contents: contents,
            replyTo: 123
        )

        XCTAssertEqual(request["@type"] as? String, "sendMessageAlbum")
        XCTAssertEqual(request["chat_id"] as? Int64, 100)

        let media = request["input_message_contents"] as? [[String: Any]]
        XCTAssertEqual(media?.count, 2)

        let reply = request["reply_to"] as? [String: Any]
        XCTAssertEqual(reply?["message_id"] as? Int64, 123)
    }
}
