import Foundation
import XCTest
@testable import MorganCRMWebCore

final class BotReplyMarkupTests: XCTestCase {
    func testInlineKeyboardKeepsEveryButtonKindAndCallbackDataVerbatim() throws {
        let markup = try XCTUnwrap(TelegramReplyMarkup.from([
            "@type": "replyMarkupInlineKeyboard",
            "rows": [
                [["@type": "inlineKeyboardButton", "text": "Токен", "type": ["@type": "inlineKeyboardButtonTypeCallback", "data": "YXBpdG9rZW4="]],
                 ["@type": "inlineKeyboardButton", "text": "Сайт", "type": ["@type": "inlineKeyboardButtonTypeUrl", "url": "https://example.com"]]],
                [["@type": "inlineKeyboardButton", "text": "Открыть", "type": ["@type": "inlineKeyboardButtonTypeWebApp", "url": "https://app.example.com"]]],
                [["@type": "inlineKeyboardButton", "text": "Купить", "type": ["@type": "inlineKeyboardButtonTypeBuy"]]]
            ]
        ]))
        XCTAssertEqual(markup.kind, .inline)
        XCTAssertEqual(markup.rows.count, 3)
        XCTAssertEqual(markup.rows[0][0].action, .callback("YXBpdG9rZW4="))
        XCTAssertEqual(markup.rows[0][1].action, .url("https://example.com"))
        XCTAssertEqual(markup.rows[1][0].action, .webApp("https://app.example.com"))
        XCTAssertEqual(markup.rows[2][0].action, .unsupported)
    }

    func testReplyKeyboardRemoveAndForceReply() throws {
        let keyboard = try XCTUnwrap(TelegramReplyMarkup.from([
            "@type": "replyMarkupShowKeyboard", "one_time": true, "input_field_placeholder": "Выберите бота",
            "rows": [[["@type": "keyboardButton", "text": "@bot", "type": ["@type": "keyboardButtonTypeText"]],
                      ["@type": "keyboardButton", "text": "Телефон", "type": ["@type": "keyboardButtonTypeRequestPhoneNumber"]]]]
        ]))
        XCTAssertEqual(keyboard.kind, .keyboard)
        XCTAssertTrue(keyboard.oneTime)
        XCTAssertEqual(keyboard.placeholder, "Выберите бота")
        XCTAssertEqual(keyboard.rows[0].map(\.action), [.text, .requestPhone])

        XCTAssertEqual(TelegramReplyMarkup.from(["@type": "replyMarkupRemoveKeyboard"])?.kind, .remove)
        XCTAssertEqual(TelegramReplyMarkup.from(["@type": "replyMarkupForceReply"])?.kind, .forceReply)
        XCTAssertNil(TelegramReplyMarkup.from(["@type": "replyMarkupInlineKeyboard", "rows": []]))
        XCTAssertNil(TelegramReplyMarkup.from(nil))
    }

    func testMessageCarriesItsMarkupToTheDTO() throws {
        let message = try XCTUnwrap(TelegramMessage.fromMessageObject([
            "id": 7, "chat_id": 1, "date": 1_700_000_000, "is_outgoing": false,
            "content": ["@type": "messageText", "text": ["@type": "formattedText", "text": "Выберите", "entities": []]],
            "reply_markup": ["@type": "replyMarkupInlineKeyboard", "rows": [[["@type": "inlineKeyboardButton", "text": "Да", "type": ["@type": "inlineKeyboardButtonTypeCallback", "data": "eWVz"]]]]]
        ]))
        let dto = MessageDTO(message)
        XCTAssertEqual(dto.replyMarkup?.kind, "inline")
        XCTAssertEqual(dto.replyMarkup?.rows.first?.first?.type, "callback")
        XCTAssertEqual(dto.replyMarkup?.rows.first?.first?.value, "eWVz")
    }
}
