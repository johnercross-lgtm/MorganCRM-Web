import Foundation

/// Temporary diagnostics for the life of an outgoing message: identifiers and
/// states only, never text. On by default; `MORGANCRM_SEND_TRACE=0` disables it.
enum SendTrace {
    static let isEnabled = ProcessInfo.processInfo.environment["MORGANCRM_SEND_TRACE"] != "0"

    static func log(_ event: String, chat: Int64, _ fields: KeyValuePairs<String, String>) {
        guard isEnabled else { return }
        let details = fields.map { "\($0.key)=\($0.value)" }.joined(separator: " ")
        print("[send-trace] \(ISO8601DateFormatter().string(from: Date())) \(event) chat=\(chat) \(details)")
    }

    static func state(_ state: TelegramSendingState) -> String {
        switch state {
        case .sent: "sent"
        case .sending: "sending"
        case .failed: "failed"
        }
    }
}
