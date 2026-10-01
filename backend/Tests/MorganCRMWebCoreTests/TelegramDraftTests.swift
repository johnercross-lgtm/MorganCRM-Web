import XCTest
@testable import MorganCRMWebCore

final class TelegramDraftTests: XCTestCase {
    func testChatParsesCloudTextDraftAndReply() throws {
        let raw: [String: Any] = [
            "id": 100,
            "title": "Draft chat",
            "draft_message": [
                "@type": "draftMessage",
                "reply_to": [
                    "@type": "inputMessageReplyToMessage",
                    "message_id": 777,
                    "quote": NSNull(),
                    "checklist_task_id": 0,
                    "poll_option_id": ""
                ],
                "date": 1_800_000_000,
                "content": [
                    "@type": "draftMessageContentText",
                    "text": [
                        "@type": "formattedText",
                        "text": "Позвонить завтра",
                        "entities": []
                    ],
                    "link_preview_options": NSNull()
                ],
                "effect_id": 0,
                "suggested_post_info": NSNull()
            ]
        ]

        let chat = try XCTUnwrap(
            TelegramChat.fromChatObject(raw)
        )

        XCTAssertEqual(
            chat.draftText,
            "Позвонить завтра"
        )

        XCTAssertEqual(
            chat.draftReplyToMessageID,
            777
        )
    }

    func testDraftPayloadMatchesBundledTDLibSchema() throws {
        let payload = try XCTUnwrap(
            TelegramEngine.draftMessageObject(
                text: "Тест",
                replyTo: 55,
                date: 1_800_000_000
            )
        )

        XCTAssertEqual(
            payload["@type"] as? String,
            "draftMessage"
        )

        let content = try XCTUnwrap(
            payload["content"] as? [String: Any]
        )

        XCTAssertEqual(
            content["@type"] as? String,
            "draftMessageContentText"
        )

        let reply = try XCTUnwrap(
            payload["reply_to"] as? [String: Any]
        )

        XCTAssertEqual(
            reply["@type"] as? String,
            "inputMessageReplyToMessage"
        )

        XCTAssertEqual(
            (reply["message_id"] as? NSNumber)?.int64Value,
            55
        )
    }

    func testEmptyDraftClearsTelegramDraft() {
        XCTAssertNil(
            TelegramEngine.draftMessageObject(
                text: "",
                replyTo: nil,
                date: 1_800_000_000
            )
        )
    }
}
