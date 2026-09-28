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

struct CRMUsefulLinkRecord: Sendable, Equatable {
    let id: String
    let telegramChatID: Int64
    var title: String
    var url: String
    var sortOrder: Int
}
