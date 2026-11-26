import Foundation

/// The buttons a bot puts under a message (inline keyboard) or in place of the
/// keyboard (reply keyboard), kept as TDLib sent them.
struct TelegramReplyMarkup: Equatable, Hashable {
    enum Kind: String { case inline, keyboard, remove, forceReply }

    enum Action: Equatable, Hashable {
        /// A reply-keyboard button: sends its own text.
        case text
        case url(String)
        /// Base64, exactly as TDLib has it; it goes back unchanged.
        case callback(String)
        case webApp(String)
        case switchInline(String)
        case loginURL(String)
        case copyText(String)
        case requestPhone
        case requestLocation
        case requestPoll
        /// Buy, games, user pickers…: shown, but not something this client can do.
        case unsupported
    }

    struct Button: Equatable, Hashable {
        let text: String
        let action: Action
    }

    let kind: Kind
    let rows: [[Button]]
    let placeholder: String?
    let oneTime: Bool
    let persistent: Bool

    static func from(_ object: [String: Any]?) -> TelegramReplyMarkup? {
        guard let object else { return nil }
        switch object.string(forKey: "@type") {
        case "replyMarkupInlineKeyboard":
            let rows = parseRows(object.array(forKey: "rows"), inline: true)
            return rows.isEmpty ? nil : TelegramReplyMarkup(kind: .inline, rows: rows, placeholder: nil, oneTime: false, persistent: false)
        case "replyMarkupShowKeyboard":
            let rows = parseRows(object.array(forKey: "rows"), inline: false)
            return rows.isEmpty ? nil : TelegramReplyMarkup(
                kind: .keyboard, rows: rows,
                placeholder: object.string(forKey: "input_field_placeholder").flatMap { $0.isEmpty ? nil : $0 },
                oneTime: object.bool(forKey: "one_time") ?? false,
                persistent: object.bool(forKey: "is_persistent") ?? false
            )
        case "replyMarkupRemoveKeyboard":
            return TelegramReplyMarkup(kind: .remove, rows: [], placeholder: nil, oneTime: false, persistent: false)
        case "replyMarkupForceReply":
            return TelegramReplyMarkup(
                kind: .forceReply, rows: [],
                placeholder: object.string(forKey: "input_field_placeholder").flatMap { $0.isEmpty ? nil : $0 },
                oneTime: false, persistent: false
            )
        default:
            return nil
        }
    }

    private static func parseRows(_ rows: [Any]?, inline: Bool) -> [[Button]] {
        (rows ?? []).compactMap { row in
            let buttons = (row as? [Any] ?? []).compactMap { ($0 as? [String: Any]).flatMap { inline ? inlineButton($0) : keyboardButton($0) } }
            return buttons.isEmpty ? nil : buttons
        }
    }

    private static func inlineButton(_ object: [String: Any]) -> Button? {
        guard let text = object.string(forKey: "text") else { return nil }
        let type = object.dictionary(forKey: "type") ?? [:]
        let action: Action
        switch type.string(forKey: "@type") {
        case "inlineKeyboardButtonTypeUrl": action = type.string(forKey: "url").map(Action.url) ?? .unsupported
        case "inlineKeyboardButtonTypeCallback": action = type.string(forKey: "data").map(Action.callback) ?? .unsupported
        case "inlineKeyboardButtonTypeWebApp": action = type.string(forKey: "url").map(Action.webApp) ?? .unsupported
        case "inlineKeyboardButtonTypeSwitchInline": action = .switchInline(type.string(forKey: "query") ?? "")
        case "inlineKeyboardButtonTypeLoginUrl": action = type.string(forKey: "url").map(Action.loginURL) ?? .unsupported
        case "inlineKeyboardButtonTypeCopyText": action = type.string(forKey: "text").map(Action.copyText) ?? .unsupported
        default: action = .unsupported
        }
        return Button(text: text, action: action)
    }

    private static func keyboardButton(_ object: [String: Any]) -> Button? {
        guard let text = object.string(forKey: "text") else { return nil }
        let type = object.dictionary(forKey: "type") ?? [:]
        let action: Action
        switch type.string(forKey: "@type") {
        case "keyboardButtonTypeText": action = .text
        case "keyboardButtonTypeRequestPhoneNumber": action = .requestPhone
        case "keyboardButtonTypeRequestLocation": action = .requestLocation
        case "keyboardButtonTypeRequestPoll": action = .requestPoll
        case "keyboardButtonTypeWebApp": action = type.string(forKey: "url").map(Action.webApp) ?? .unsupported
        default: action = .unsupported
        }
        return Button(text: text, action: action)
    }
}
