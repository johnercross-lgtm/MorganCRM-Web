import XCTest
@testable import MorganCRMWebCore

final class TranscriptTests: XCTestCase {
    func testParsesFinalPendingAndErrorResults() {
        let text = TelegramTranscript.from(["@type": "speechRecognitionResultText", "text": "Привет"])
        XCTAssertEqual(text?.state, .text)
        XCTAssertEqual(text?.text, "Привет")

        let pending = TelegramTranscript.from(["@type": "speechRecognitionResultPending", "partial_text": "При"])
        XCTAssertEqual(pending?.state, .pending)
        XCTAssertEqual(pending?.text, "При")

        let failed = TelegramTranscript.from(["@type": "speechRecognitionResultError", "error": ["message": "Premium required"]])
        XCTAssertEqual(failed?.state, .error)
        XCTAssertEqual(failed?.error, "Premium required")

        XCTAssertNil(TelegramTranscript.from(nil))
        XCTAssertNil(TelegramTranscript.from(["@type": "other"]))
    }
}
