import XCTest
@testable import MorganCRMWebCore

final class ChatSendRightsTests: XCTestCase {
    func testAdministratorWritesEvenWhenMembersCannot() {
        XCTAssertTrue(ChatSendRights.canSend(defaultAllows: false, isChannel: false, status: ["@type": "chatMemberStatusAdministrator"]))
        XCTAssertTrue(ChatSendRights.canSend(defaultAllows: false, isChannel: false, status: ["@type": "chatMemberStatusCreator", "is_member": true]))
    }
    func testPlainMemberFollowsDefaults() {
        let member: [String: Any] = ["@type": "chatMemberStatusMember"]
        XCTAssertFalse(ChatSendRights.canSend(defaultAllows: false, isChannel: false, status: member))
        XCTAssertTrue(ChatSendRights.canSend(defaultAllows: true, isChannel: false, status: member))
        XCTAssertFalse(ChatSendRights.canSend(defaultAllows: true, isChannel: true, status: member))
    }
    func testChannelNeedsPostRight() {
        let admin: [String: Any] = ["@type": "chatMemberStatusAdministrator", "rights": ["can_post_messages": true]]
        XCTAssertTrue(ChatSendRights.canSend(defaultAllows: true, isChannel: true, status: admin))
        XCTAssertFalse(ChatSendRights.canSend(defaultAllows: true, isChannel: true, status: ["@type": "chatMemberStatusAdministrator", "rights": ["can_post_messages": false]]))
    }
    func testRestrictedLeftBanned() {
        XCTAssertTrue(ChatSendRights.canSend(defaultAllows: false, isChannel: false, status: ["@type": "chatMemberStatusRestricted", "is_member": true, "permissions": ["can_send_basic_messages": true]]))
        XCTAssertFalse(ChatSendRights.canSend(defaultAllows: true, isChannel: false, status: ["@type": "chatMemberStatusRestricted", "is_member": true, "permissions": ["can_send_basic_messages": false]]))
        XCTAssertFalse(ChatSendRights.canSend(defaultAllows: true, isChannel: false, status: ["@type": "chatMemberStatusLeft"]))
        XCTAssertFalse(ChatSendRights.canSend(defaultAllows: true, isChannel: false, status: ["@type": "chatMemberStatusBanned"]))
    }
}
