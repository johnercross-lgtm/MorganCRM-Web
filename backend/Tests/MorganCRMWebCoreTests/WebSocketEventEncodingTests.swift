import Foundation
import XCTest
@testable import MorganCRMWebCore

final class WebSocketEventEncodingTests: XCTestCase {
    func testWebSocketDatesUseTheSameISO8601FormatAsHTTPResponses() throws {
        struct DateProbe: Encodable {
            let date: Date
        }

        let data = try WebSocketEventEncoder.make().encode(
            DateProbe(date: Date(timeIntervalSince1970: 0))
        )
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: String])

        XCTAssertEqual(object["date"], "1970-01-01T00:00:00Z")
    }
}
