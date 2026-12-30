import Foundation

/// Whether *this account* may write in a group or channel. A chat's default
/// permissions only describe ordinary members: an administrator or the
/// creator can write even when members cannot, a channel only lets
/// administrators with the right post, and a restricted, left or banned
/// account cannot write at all.
enum ChatSendRights {
    static func canSend(defaultAllows: Bool, isChannel: Bool, status: [String: Any]?) -> Bool {
        guard let status else { return defaultAllows }
        switch status.string(forKey: "@type") {
        case "chatMemberStatusCreator":
            return status.bool(forKey: "is_member") ?? true
        case "chatMemberStatusAdministrator":
            guard isChannel else { return true }
            return status.dictionary(forKey: "rights")?.bool(forKey: "can_post_messages") == true
        case "chatMemberStatusMember":
            return isChannel ? false : defaultAllows
        case "chatMemberStatusRestricted":
            guard status.bool(forKey: "is_member") ?? true else { return false }
            return status.dictionary(forKey: "permissions")?.bool(forKey: "can_send_basic_messages") == true
        case "chatMemberStatusLeft", "chatMemberStatusBanned":
            return false
        default:
            return defaultAllows
        }
    }
}
