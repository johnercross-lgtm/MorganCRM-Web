import Foundation
import XCTest
@testable import MorganCRMWebCore

/// Mentions travel from TDLib entities to ranges the browser can make
/// clickable; these checks pin the mapping down without a Telegram session.
final class MentionTests: XCTestCase {
    private func message(text: String, entities: [[String: Any]], sender: Int64 = 3) -> TelegramMessage {
        TelegramMessage.fromMessageObject([
            "id": 10, "chat_id": -100, "date": 1_800_000_000, "is_outgoing": false,
            "sender_id": ["@type": "messageSenderUser", "user_id": sender],
            "content": [
                "@type": "messageText",
                "text": ["@type": "formattedText", "text": text, "entities": entities]
            ]
        ])!
    }

    private func entity(_ offset: Int, _ length: Int, _ type: [String: Any]) -> [String: Any] {
        ["@type": "textEntity", "offset": offset, "length": length, "type": type]
    }

    func testUsernameAndNameMentionsBecomeRanges() {
        let text = "Привет @eugen_ta и Oleksandr"
        let dto = MessageDTO(message(text: text, entities: [
            entity(7, 9, ["@type": "textEntityTypeMention"]),
            entity(19, 9, ["@type": "textEntityTypeMentionName", "user_id": 42])
        ]))
        XCTAssertEqual(dto.mentions, [
            MentionDTO(offset: 7, length: 9, userID: nil, username: "eugen_ta"),
            MentionDTO(offset: 19, length: 9, userID: "42", username: nil)
        ])
        XCTAssertEqual(dto.senderUserID, "3")
    }

    func testOtherEntitiesAreNotMentions() {
        let dto = MessageDTO(message(text: "https://example.com **x**", entities: [
            entity(0, 19, ["@type": "textEntityTypeUrl"]),
            entity(20, 5, ["@type": "textEntityTypeBold"])
        ]))
        XCTAssertTrue(dto.mentions.isEmpty)
    }

    func testAMentionOfYouIsRecognisedByUsernameOrByID() {
        let me = TelegramIdentity(userID: 7, username: "Eugen_TA")
        let byUsername = MessageDTO(message(text: "@eugen_ta глянь", entities: [
            entity(0, 9, ["@type": "textEntityTypeMention"])
        ]), me: me)
        XCTAssertTrue(byUsername.mentionsMe, "Username сравнивается без учёта регистра.")

        let byID = MessageDTO(message(text: "Євген глянь", entities: [
            entity(0, 5, ["@type": "textEntityTypeMentionName", "user_id": 7])
        ]), me: me)
        XCTAssertTrue(byID.mentionsMe)

        let someoneElse = MessageDTO(message(text: "@olha глянь", entities: [
            entity(0, 5, ["@type": "textEntityTypeMention"])
        ]), me: me)
        XCTAssertFalse(someoneElse.mentionsMe)
    }

    func testOffsetsAreUTF16LikeTheBrowsers() {
        // An emoji is two UTF-16 units; the range after it must not drift.
        let text = "👋 @eugen_ta"
        let dto = MessageDTO(message(text: text, entities: [entity(3, 9, ["@type": "textEntityTypeMention"])]))
        XCTAssertEqual(dto.mentions.first?.offset, 3)
        XCTAssertEqual((text as NSString).substring(with: NSRange(location: 3, length: 9)), "@eugen_ta")
    }

    func testAMentionRangeOutsideTheTextIsDropped() {
        let dto = MessageDTO(message(text: "коротко", entities: [entity(4, 30, ["@type": "textEntityTypeMention"])]))
        XCTAssertTrue(dto.mentions.isEmpty)
    }
}
