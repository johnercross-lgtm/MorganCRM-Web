import Foundation

struct MeetingLinkSettingsDTO: Codable, Sendable {
    let primaryMeetURL: String
}

struct MeetingLinkSettingsInput: Decodable, Sendable {
    let primaryMeetURL: String
}

/// Workspace-level meeting link. It is kept locally, alongside other
/// workspace connection settings, and is never sent anywhere except Telegram
/// when the user explicitly sends an invitation.
actor MeetingLinkService {
    private let account = "workspace.primary-meet-url"
    func snapshot() -> MeetingLinkSettingsDTO {
        let saved = (try? KeychainStore.read(account)) ?? nil
        return MeetingLinkSettingsDTO(primaryMeetURL: saved ?? "")
    }

    func configure(_ input: MeetingLinkSettingsInput) throws -> MeetingLinkSettingsDTO {
        let value = input.primaryMeetURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: value),
              url.scheme == "https",
              url.host?.lowercased() == "meet.google.com",
              !url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/")).isEmpty else {
            throw MeetingLinkError.invalidURL
        }
        try KeychainStore.save(url.absoluteString, account: account)
        return MeetingLinkSettingsDTO(primaryMeetURL: url.absoluteString)
    }

    enum MeetingLinkError: LocalizedError {
        case invalidURL

        var errorDescription: String? {
            "Укажите корректную ссылку Google Meet формата https://meet.google.com/…"
        }
    }
}
