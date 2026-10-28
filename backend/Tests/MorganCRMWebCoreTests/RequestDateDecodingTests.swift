import Foundation
import XCTest
@testable import MorganCRMWebCore

/// Hummingbird decodes request bodies with Foundation's `.iso8601` strategy.
/// The web client must send dates in exactly that form.
final class RequestDateDecodingTests: XCTestCase {
    private var decoder: JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return decoder
    }

    func testTaskInputAcceptsISODateWithoutMilliseconds() throws {
        let body = #"{"title":"Позвонить","dueDate":"2026-10-08T12:00:00Z","hasExplicitTime":true,"priority":"high","note":"x"}"#
        let input = try decoder.decode(CreateTaskInput.self, from: Data(body.utf8))
        XCTAssertEqual(input.dueDate, Date(timeIntervalSince1970: 1_791_460_800))
        XCTAssertEqual(input.priority, .high)
        XCTAssertEqual(input.hasExplicitTime, true)
    }

    func testUnixSecondsAreRejected() {
        // The old client sent `nextActionDueAt: 1791460800`, which failed here.
        XCTAssertThrowsError(try decoder.decode(CRMUpdateInput.self, from: Data(#"{"nextActionDueAt":1791460800}"#.utf8)))
        XCTAssertNoThrow(try decoder.decode(CRMUpdateInput.self, from: Data(#"{"nextActionDueAt":"2026-10-08T12:00:00Z"}"#.utf8)))
    }

    func testBodylessToggleStillDecodesAsToggle() throws {
        let input = try decoder.decode(UpdateTaskInput.self, from: Data(#"{"toggle":true}"#.utf8))
        XCTAssertEqual(input.toggle, true)
        XCTAssertNil(input.priority)
    }
}
