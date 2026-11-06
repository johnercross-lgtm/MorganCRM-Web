import Foundation

struct CRMClientAccessRecord: Sendable, Equatable {
    let id: String
    let telegramChatID: Int64
    var title: String
    var login: String
    var url: String
    var note: String
    var sortOrder: Int
}

/// Credentials imported for a CRM project folder. The password itself remains
/// in Keychain; SQLite stores only the login and import metadata.
struct CRMProjectAccessRecord: Sendable, Equatable {
    var id: String
    var projectID: String
    var title: String
    var sourceName: String
    var sourceKey: String
    var login: String
    var loginSyncState: String
    var passwordSyncState: String
    var lastSyncedAt: Date?
}

struct CRMUsefulLinkRecord: Sendable, Equatable {
    let id: String
    let telegramChatID: Int64
    var title: String
    var url: String
    var sortOrder: Int
}
