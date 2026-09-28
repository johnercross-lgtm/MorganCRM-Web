import Foundation
import Hummingbird
import Security

struct GoogleCalendarEventDTO: Codable, Identifiable, Sendable {
    let id: String
    let title: String
    let startsAt: String
    let endsAt: String
    let isAllDay: Bool
    let htmlLink: String?
}

struct GoogleCalendarSnapshotDTO: Codable, Sendable {
    let configured: Bool
    let connected: Bool
    let events: [GoogleCalendarEventDTO]
    let error: String?
}

struct GoogleCalendarSettingsInput: Decodable, Sendable {
    let clientID: String
    let clientSecret: String
    let redirectURI: String?
}


private struct CalendarListResponse: Decodable {
    let items: [CalendarListItem]
}

private struct CalendarListItem: Decodable {
    let id: String
    let summary: String?
}

/// Read-only Google Calendar bridge for the daily Focus plan. OAuth secrets and
/// refresh tokens never enter the browser or CRM SQLite database.
actor GoogleCalendarService {
    private struct Configuration {
        let clientID: String
        let clientSecret: String
        let redirectURI: String

        init?() {
            let environment = ProcessInfo.processInfo.environment
            let environmentID = environment["MORGANCRM_GOOGLE_CLIENT_ID"]?.trimmingCharacters(in: .whitespacesAndNewlines)
            let environmentSecret = environment["MORGANCRM_GOOGLE_CLIENT_SECRET"]?.trimmingCharacters(in: .whitespacesAndNewlines)
            if let environmentID, !environmentID.isEmpty, let environmentSecret, !environmentSecret.isEmpty {
                clientID = environmentID
                clientSecret = environmentSecret
                redirectURI = environment["MORGANCRM_GOOGLE_REDIRECT_URI"] ?? Self.defaultRedirectURI
                return
            }
            guard let savedID = try? KeychainStore.read("google.calendar.oauth.client-id"), !savedID.isEmpty,
                  let savedSecret = try? KeychainStore.read("google.calendar.oauth.client-secret"), !savedSecret.isEmpty else { return nil }
            clientID = savedID
            clientSecret = savedSecret
            redirectURI = (try? KeychainStore.read("google.calendar.oauth.redirect-uri")) ?? Self.defaultRedirectURI
        }

        static let defaultRedirectURI = "http://127.0.0.1:8081/api/calendar/google/callback"
    }

    private struct Tokens: Codable {
        var accessToken: String
        var refreshToken: String?
        var expiresAt: Date
    }

    private struct TokenResponse: Decodable {
        let access_token: String
        let refresh_token: String?
        let expires_in: Double
    }

    private struct EventsResponse: Decodable {
        let items: [Event]
    }

    private struct Event: Decodable {
        struct EventDate: Decodable {
            let dateTime: String?
            let date: String?
        }
        let id: String
        let summary: String?
        let start: EventDate
        let end: EventDate
        let htmlLink: String?
    }

    private let stateAccount = "google.calendar.oauth.state"
    private let tokensAccount = "google.calendar.oauth.tokens"

    /// Stores the OAuth client credentials in the macOS Keychain. The browser
    /// receives only the resulting connection status, never the secret.
    func configure(_ input: GoogleCalendarSettingsInput) throws -> GoogleCalendarSnapshotDTO {
        let clientID = input.clientID.trimmingCharacters(in: .whitespacesAndNewlines)
        let clientSecret = input.clientSecret.trimmingCharacters(in: .whitespacesAndNewlines)
        let redirectURI = input.redirectURI?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clientID.isEmpty, !clientSecret.isEmpty else { throw CalendarError.invalidConfiguration }
        guard let redirectURI = (redirectURI?.isEmpty == false ? redirectURI : Configuration.defaultRedirectURI),
              let url = URL(string: redirectURI), url.scheme == "http" || url.scheme == "https" else {
            throw CalendarError.invalidConfiguration
        }
        try KeychainStore.save(clientID, account: "google.calendar.oauth.client-id")
        try KeychainStore.save(clientSecret, account: "google.calendar.oauth.client-secret")
        try KeychainStore.save(url.absoluteString, account: "google.calendar.oauth.redirect-uri")
        return GoogleCalendarSnapshotDTO(configured: true, connected: false, events: [], error: nil)
    }

    func snapshot() async -> GoogleCalendarSnapshotDTO {
        guard let configuration = Configuration() else {
            return GoogleCalendarSnapshotDTO(configured: false, connected: false, events: [], error: nil)
        }
        do {
            let token = try await activeToken(configuration)
            return GoogleCalendarSnapshotDTO(configured: true, connected: true, events: try await todayEvents(accessToken: token), error: nil)
        } catch CalendarError.notConnected {
            return GoogleCalendarSnapshotDTO(configured: true, connected: false, events: [], error: nil)
        } catch {
            return GoogleCalendarSnapshotDTO(configured: true, connected: true, events: [], error: error.localizedDescription)
        }
    }

    func authorizationURL() throws -> String {
        guard let configuration = Configuration() else { throw CalendarError.notConfigured }
        let state = secureState()
        try KeychainStore.save(state, account: stateAccount)
        var components = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        components.queryItems = [
            URLQueryItem(name: "client_id", value: configuration.clientID),
            URLQueryItem(name: "redirect_uri", value: configuration.redirectURI),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "scope", value: "https://www.googleapis.com/auth/calendar.readonly"),
            URLQueryItem(name: "access_type", value: "offline"),
            URLQueryItem(name: "include_granted_scopes", value: "true"),
            URLQueryItem(name: "prompt", value: "consent"),
            URLQueryItem(name: "state", value: state),
        ]
        guard let url = components.url?.absoluteString else { throw CalendarError.invalidResponse }
        return url
    }

    func completeAuthorization(code: String, state: String) async throws {
        guard let configuration = Configuration() else { throw CalendarError.notConfigured }
        guard let expectedState = try KeychainStore.read(stateAccount), expectedState == state else { throw CalendarError.invalidState }
        let tokens = try await requestTokens(
            configuration: configuration,
            parameters: [
                "code": code,
                "client_id": configuration.clientID,
                "client_secret": configuration.clientSecret,
                "redirect_uri": configuration.redirectURI,
                "grant_type": "authorization_code",
            ],
            previousRefreshToken: nil
        )
        try save(tokens)
    }

    private func activeToken(_ configuration: Configuration) async throws -> String {
        var tokens = try loadTokens()
        if tokens.expiresAt.timeIntervalSinceNow > 60 { return tokens.accessToken }
        guard let refreshToken = tokens.refreshToken else { throw CalendarError.notConnected }
        tokens = try await requestTokens(
            configuration: configuration,
            parameters: [
                "client_id": configuration.clientID,
                "client_secret": configuration.clientSecret,
                "refresh_token": refreshToken,
                "grant_type": "refresh_token",
            ],
            previousRefreshToken: refreshToken
        )
        try save(tokens)
        return tokens.accessToken
    }

    private func requestTokens(configuration: Configuration, parameters: [String: String], previousRefreshToken: String?) async throws -> Tokens {
        var request = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = parameters.map { key, value in
            "\(formEncoded(key))=\(formEncoded(value))"
        }.sorted().joined(separator: "&").data(using: .utf8)
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { throw CalendarError.authorizationFailed }
        let token = try JSONDecoder().decode(TokenResponse.self, from: data)
        return Tokens(accessToken: token.access_token, refreshToken: token.refresh_token ?? previousRefreshToken, expiresAt: Date().addingTimeInterval(token.expires_in))
    }

    private func calendarID(named name: String, accessToken: String) async throws -> String {
        var request = URLRequest(url: URL(string: "https://www.googleapis.com/calendar/v3/users/me/calendarList")!)
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")

        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse,
              (200..<300).contains(http.statusCode) else {
            throw CalendarError.calendarUnavailable
        }

        let payload = try JSONDecoder().decode(CalendarListResponse.self, from: data)

        guard let calendar = payload.items.first(where: {
            ($0.summary ?? "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .caseInsensitiveCompare(name) == .orderedSame
        }) else {
            throw CalendarError.calendarUnavailable
        }

        return calendar.id
    }

    private func todayEvents(accessToken: String) async throws -> [GoogleCalendarEventDTO] {
        let calendar = Calendar.current
        let start = calendar.startOfDay(for: Date())
        let end = calendar.date(byAdding: .day, value: 1, to: start) ?? start.addingTimeInterval(86_400)
        let calendarID = try await calendarID(named: "MyChatBot", accessToken: accessToken)

        let allowedCalendarIDCharacters = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~@"))

        let encodedCalendarID = calendarID.addingPercentEncoding(withAllowedCharacters: allowedCalendarIDCharacters) ?? calendarID

        var components = URLComponents(string: "https://www.googleapis.com/calendar/v3/calendars/\(encodedCalendarID)/events")!
        components.queryItems = [
            URLQueryItem(name: "timeMin", value: ISO8601DateFormatter().string(from: start)),
            URLQueryItem(name: "timeMax", value: ISO8601DateFormatter().string(from: end)),
            URLQueryItem(name: "singleEvents", value: "true"),
            URLQueryItem(name: "orderBy", value: "startTime"),
            URLQueryItem(name: "timeZone", value: TimeZone.current.identifier),
        ]
        var request = URLRequest(url: components.url!)
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { throw CalendarError.calendarUnavailable }
        let payload = try JSONDecoder().decode(EventsResponse.self, from: data)
        return payload.items.compactMap { item in
            let startsAt = item.start.dateTime ?? item.start.date
            let endsAt = item.end.dateTime ?? item.end.date
            guard let startsAt, let endsAt else { return nil }
            return GoogleCalendarEventDTO(id: item.id, title: item.summary ?? "Без названия", startsAt: startsAt, endsAt: endsAt, isAllDay: item.start.dateTime == nil, htmlLink: item.htmlLink)
        }
    }

    private func formEncoded(_ value: String) -> String {
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
    }

    private func loadTokens() throws -> Tokens {
        guard let raw = try KeychainStore.read(tokensAccount), let data = raw.data(using: .utf8) else { throw CalendarError.notConnected }
        return try JSONDecoder().decode(Tokens.self, from: data)
    }

    private func save(_ tokens: Tokens) throws {
        let data = try JSONEncoder().encode(tokens)
        guard let raw = String(data: data, encoding: .utf8) else { throw CalendarError.invalidResponse }
        try KeychainStore.save(raw, account: tokensAccount)
    }

    private func secureState() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return bytes.map { String(format: "%02x", $0) }.joined()
    }

    enum CalendarError: LocalizedError {
        case notConfigured, notConnected, invalidState, authorizationFailed, calendarUnavailable, invalidResponse, invalidConfiguration
        var errorDescription: String? {
            switch self {
            case .notConfigured: return "Google Calendar ещё не настроен."
            case .notConnected: return "Google Calendar ещё не подключён."
            case .invalidState: return "Не удалось подтвердить авторизацию Google."
            case .authorizationFailed: return "Google не выдал доступ к календарю."
            case .calendarUnavailable: return "Не удалось загрузить события Google Calendar."
            case .invalidResponse: return "Google Calendar вернул некорректный ответ."
            case .invalidConfiguration: return "Проверьте Client ID, Client Secret и адрес возврата Google."
            }
        }
    }
}
