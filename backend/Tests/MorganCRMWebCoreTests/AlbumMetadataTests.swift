import Foundation
import XCTest
@testable import MorganCRMWebCore

final class AlbumMetadataTests: XCTestCase {

    private func rawMessage(albumID: Int64) -> [String: Any] {
        [
            "@type": "message",
            "id": Int64(12345),
            "chat_id": Int64(100),
            "date": 1_800_000_000,
            "is_outgoing": false,
            "media_album_id": albumID,
            "content": [
                "@type": "messagePhoto",
                "photo": [
                    "@type": "photo",
                    "sizes": []
                ]
            ]
        ]
    }

    func testAlbumIDIsPreserved() throws {
        let message = try XCTUnwrap(
            TelegramMessage.fromMessageObject(
                rawMessage(albumID: 987654321)
            )
        )

        XCTAssertEqual(message.mediaAlbumID, 987654321)
        XCTAssertEqual(
            MessageDTO(message).mediaAlbumID,
            "987654321"
        )
    }

    func testOrdinaryPhotoHasNoAlbumID() throws {
        let message = try XCTUnwrap(
            TelegramMessage.fromMessageObject(
                rawMessage(albumID: 0)
            )
        )

        XCTAssertNil(message.mediaAlbumID)
        XCTAssertNil(MessageDTO(message).mediaAlbumID)
    }

    func testAlbumIDSurvivesContentUpdates() throws {
        let original = try XCTUnwrap(
            TelegramMessage.fromMessageObject(
                rawMessage(albumID: 987654321)
            )
        )

        let updated = original.withContent([
            "@type": "messagePhoto",
            "photo": [
                "@type": "photo",
                "sizes": []
            ]
        ])

        XCTAssertEqual(updated.mediaAlbumID, 987654321)
    }
}
