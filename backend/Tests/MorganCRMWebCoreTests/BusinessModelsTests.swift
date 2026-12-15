import XCTest
@testable import MorganCRMWebCore

final class BusinessModelsTests: XCTestCase {
    func testAudienceRoundTrip() {
        for audience in [BusinessAudience.all, .new, .existing, .contacts, .nonContacts] {
            XCTAssertEqual(BusinessAudience(recipients: audience.recipients), audience)
        }
        XCTAssertEqual(BusinessAudience(recipients: ["chat_ids": [5]]), .custom)
    }

    func testQuickReplyParsing() {
        let item = QuickReplyDTO.from(["id": 3, "name": "price", "message_count": 2,
                                       "first_message": ["content": ["@type": "messageText", "text": ["text": "Цена 10"]]]])
        XCTAssertEqual(item?.name, "price")
        XCTAssertEqual(item?.text, "Цена 10")
        XCTAssertEqual(item?.messageCount, 2)
    }

    func testGreetingValidation() {
        XCTAssertThrowsError(try BusinessGreetingDTO(enabled: true, shortcutID: 1, audience: .new, inactivityDays: 10).tdObject())
        XCTAssertNoThrow(try BusinessGreetingDTO(enabled: true, shortcutID: 1, audience: .new, inactivityDays: 14).tdObject())
        XCTAssertThrowsError(try BusinessGreetingDTO(enabled: true, shortcutID: nil, audience: .new, inactivityDays: 7).tdObject())
    }

    func testOpeningHoursValidation() {
        let ok = BusinessHoursDTO(enabled: true, timeZone: "Europe/Kyiv", intervals: [.init(startMinute: 540, endMinute: 1080)])
        XCTAssertNoThrow(try ok.tdObject())
        let overlap = BusinessHoursDTO(enabled: true, timeZone: "Europe/Kyiv", intervals: [.init(startMinute: 540, endMinute: 1080), .init(startMinute: 600, endMinute: 700)])
        XCTAssertThrowsError(try overlap.tdObject())
        XCTAssertThrowsError(try BusinessHoursDTO(enabled: true, timeZone: "Nope/Zone", intervals: ok.intervals).tdObject())
    }
}
