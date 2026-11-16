import XCTest
@testable import MorganCRMWebCore

final class AudioMediaTests: XCTestCase {
    func testTelegramAudioMessageIsAPlayableAudioDocument() {
        let content: [String: Any] = [
            "@type": "messageAudio",
            "audio": [
                "@type": "audio", "duration": 61, "title": "Song", "performer": "Band",
                "file_name": "song.mp3", "mime_type": "audio/mpeg",
                "audio": ["@type": "file", "id": 77, "size": 1_000, "expected_size": 1_000,
                          "local": ["can_be_downloaded": true], "remote": ["is_available": true]],
            ] as [String: Any],
        ]
        guard case .document(let document)? = TelegramMessageMedia.fromContent(content) else {
            return XCTFail("an audio message must not be an unsupported placeholder")
        }
        XCTAssertEqual(document.fileName, "song.mp3")
        XCTAssertEqual(document.mimeType, "audio/mpeg")
        XCTAssertEqual(document.file.id, 77)
    }

    func testAudioWithoutFileNameIsNamedAfterItsTitle() {
        let content: [String: Any] = [
            "@type": "messageAudio",
            "audio": ["title": "Song", "performer": "Band",
                      "audio": ["@type": "file", "id": 5, "size": 10] as [String: Any]] as [String: Any],
        ]
        guard case .document(let document)? = TelegramMessageMedia.fromContent(content) else { return XCTFail() }
        XCTAssertEqual(document.fileName, "Band — Song.mp3")
        XCTAssertEqual(document.mimeType, "audio/mpeg")
    }
}
