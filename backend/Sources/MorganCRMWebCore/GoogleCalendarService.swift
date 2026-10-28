import Foundation
import Hummingbird
import Security

struct GoogleCalendarDTO: Codable, Identifiable, Sendable {
    let id: String
    let summary: String
    let primary: Bool
    let backgroundColor: String?
}

struct GoogleCalendarEventDTO: Codable, Identifiable, Sendable {
    let id: String
    let calendarID: String
    let calendarSummary: String
    let calendarColor: String?
    let title: String
    let startsAt: String
    let endsAt: String
    let isAllDay: Bool
    let description: String?
    let conferenceLink: String?
    let location: String?
    let htmlLink: String?
}

struct GoogleCalendarAgendaDTO: Codable, Sendable {
    let date: String
    let calendarID: String
    let events: [GoogleCalendarEventDTO]
}

struct GoogleCalendarSnapshotDTO: Codable, Sendable {
    let configured: Bool
    let connected: Bool
    /// Kept for compatibility; explicit day agenda data comes from `/calendar/google/events`.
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
    let nextPageToken: String?
}

private struct CalendarListItem: Decodable {
    let id: String
    let summary: String?
    let primary: Bool?
    let backgroundColor: String?
}

private struct GoogleAPIErrorResponse: Decodable {
    struct Details: Decodable { let message: String? }
    let error: Details
}

/// Read-only Google Calendar bridge. OAuth credentials and tokens remain in Keychain.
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
        let nextPageToken: String?
    }

    private struct Event: Decodable {
        struct EventDate: Decodable { let dateTime: String?; let date: String? }
        struct ConferenceData: Decodable {
            struct EntryPoint: Decodable { let entryPointType: String?; let uri: String? }
            let entryPoints: [EntryPoint]?
        }

        let id: String
        let summary: String?
        let start: EventDate
        let end: EventDate
        let description: String?
        let location: String?
        let conferenceData: ConferenceData?
        let htmlLink: String?
    }

    private static let kyivTimeZone = TimeZone(identifier: "Europe/Kyiv")!
    private let stateAccount = "google.calendar.oauth.state"
    private let tokensAccount = "google.calendar.oauth.tokens"

    /// Legacy setup endpoint: it writes only user-supplied OAuth configuration to Keychain.
    func configure(_ input: GoogleCalendarSettingsInput) throws -> GoogleCalendarSnapshotDTO {
        let clientID = input.clientID.trimmingCharacters(in: .whitespacesAndNewlines)
        let clientSecret = input.clientSecret.trimmingCharacters(in: .whitespacesAndNewlines)
        let redirectURI = input.redirectURI?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clientID.isEmpty, !clientSecret.isEmpty else { throw CalendarError.invalidConfiguration }
        guard let redirectURI = (redirectURI?.isEmpty == false ? redirectURI : Configuration.defaultRedirectURI),
              let url = URL(string: redirectURI), url.scheme == "http" || url.scheme == "https" else { throw CalendarError.invalidConfiguration }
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
            _ = try await activeToken(configuration)
            return GoogleCalendarSnapshotDTO(configured: true, connected: true, events: [], error: nil)
        } catch CalendarError.notConnected {
            return GoogleCalendarSnapshotDTO(configured: true, connected: false, events: [], error: nil)
        } catch {
            log("Google Calendar connection check failed: \(error.localizedDescription)")
            return GoogleCalendarSnapshotDTO(configured: true, connected: true, events: [], error: error.localizedDescription)
        }
    }

    func calendars() async throws -> [GoogleCalendarDTO] {
        guard let configuration = Configuration() else { throw CalendarError.notConfigured }
        let token = try await activeToken(configuration)
        return try await availableCalendars(accessToken: token)
    }

    func events(date: String, calendarID: String) async throws -> GoogleCalendarAgendaDTO {
        guard let configuration = Configuration() else { throw CalendarError.notConfigured }
        let range = date.count == 7
            ? try monthRange(for: date)
            : try dayRange(for: date)
        let token = try await activeToken(configuration)
        let available = try await availableCalendars(accessToken: token)
        let selected = calendarID == "all" ? available : available.filter { $0.id == calendarID }
        guard !selected.isEmpty else { throw CalendarError.calendarUnavailable }

        var result: [GoogleCalendarEventDTO] = []
        for calendar in selected { result += try await events(in: calendar, range: range, accessToken: token) }
        result.sort {
            if $0.isAllDay != $1.isAllDay { return $0.isAllDay }
            if $0.startsAt != $1.startsAt { return $0.startsAt < $1.startsAt }
            return $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending
        }
        return GoogleCalendarAgendaDTO(date: date, calendarID: calendarID, events: result)
    }

    func authorizationURL() throws -> String {
        guard let configuration = Configuration() else { throw CalendarError.notConfigured }
        let state = secureState()
        try KeychainStore.save(state, account: stateAccount)
        var components = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        components.queryItems = [
            URLQueryItem(name: "client_id", value: configuration.clientID), URLQueryItem(name: "redirect_uri", value: configuration.redirectURI),
            URLQueryItem(name: "response_type", value: "code"), URLQueryItem(name: "scope", value: "https://www.googleapis.com/auth/calendar.readonly"),
            URLQueryItem(name: "access_type", value: "offline"), URLQueryItem(name: "include_granted_scopes", value: "true"),
            URLQueryItem(name: "prompt", value: "consent"), URLQueryItem(name: "state", value: state),
        ]
        guard let url = components.url?.absoluteString else { throw CalendarError.invalidResponse }
        return url
    }

    func completeAuthorization(code: String, state: String) async throws {
        guard let configuration = Configuration() else { throw CalendarError.notConfigured }
        guard let expectedState = try KeychainStore.read(stateAccount), expectedState == state else { throw CalendarError.invalidState }
        let tokens = try await requestTokens(configuration: configuration, parameters: [
            "code": code, "client_id": configuration.clientID, "client_secret": configuration.clientSecret,
            "redirect_uri": configuration.redirectURI, "grant_type": "authorization_code",
        ], previousRefreshToken: nil, failure: .authorizationFailed)
        try save(tokens)
    }

    private func activeToken(_ configuration: Configuration) async throws -> String {
        var tokens = try loadTokens()
        if tokens.expiresAt.timeIntervalSinceNow > 60 { return tokens.accessToken }
        guard let refreshToken = tokens.refreshToken else {
            try? KeychainStore.delete(tokensAccount)
            throw CalendarError.notConnected
        }
        do {
            tokens = try await requestTokens(configuration: configuration, parameters: [
                "client_id": configuration.clientID, "client_secret": configuration.clientSecret,
                "refresh_token": refreshToken, "grant_type": "refresh_token",
            ], previousRefreshToken: refreshToken, failure: .tokenRefreshFailed)
        } catch CalendarError.tokenRefreshFailed {
            // Google rejected the refresh token (revoked, expired or Testing-mode 7-day limit):
            // forget it so the UI offers a fresh authorization instead of a dead "connected" state.
            try? KeychainStore.delete(tokensAccount)
            throw CalendarError.notConnected
        }
        try save(tokens)
        return tokens.accessToken
    }

    private func availableCalendars(accessToken: String) async throws -> [GoogleCalendarDTO] {
        var pageToken: String?
        var calendars: [GoogleCalendarDTO] = []
        repeat {
            var components = URLComponents(string: "https://www.googleapis.com/calendar/v3/users/me/calendarList")!
            components.queryItems = [URLQueryItem(name: "maxResults", value: "250"), pageToken.map { URLQueryItem(name: "pageToken", value: $0) }].compactMap { $0 }
            let payload: CalendarListResponse = try await googleResponse(request: authenticatedRequest(url: components.url!, accessToken: accessToken), operation: "listing calendars")
            calendars += payload.items.map { GoogleCalendarDTO(id: $0.id, summary: $0.summary?.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty ?? "Без названия", primary: $0.primary ?? false, backgroundColor: $0.backgroundColor) }
            pageToken = payload.nextPageToken
        } while pageToken != nil
        return calendars.sorted { $0.primary != $1.primary ? $0.primary : $0.summary.localizedCaseInsensitiveCompare($1.summary) == .orderedAscending }
    }

    private func events(in calendar: GoogleCalendarDTO, range: (start: Date, end: Date), accessToken: String) async throws -> [GoogleCalendarEventDTO] {
        var pageToken: String?
        var result: [GoogleCalendarEventDTO] = []
        repeat {
            let encodedID = calendar.id.addingPercentEncoding(withAllowedCharacters: calendarIDPathCharacters) ?? calendar.id
            var components = URLComponents(string: "https://www.googleapis.com/calendar/v3/calendars/\(encodedID)/events")!
            components.queryItems = [
                URLQueryItem(name: "timeMin", value: rfc3339(range.start)), URLQueryItem(name: "timeMax", value: rfc3339(range.end)),
                URLQueryItem(name: "singleEvents", value: "true"), URLQueryItem(name: "orderBy", value: "startTime"),
                URLQueryItem(name: "timeZone", value: Self.kyivTimeZone.identifier), URLQueryItem(name: "maxResults", value: "250"),
                pageToken.map { URLQueryItem(name: "pageToken", value: $0) },
            ].compactMap { $0 }
            let payload: EventsResponse = try await googleResponse(request: authenticatedRequest(url: components.url!, accessToken: accessToken), operation: "loading events")
            result += payload.items.compactMap { eventDTO($0, calendar: calendar) }
            pageToken = payload.nextPageToken
        } while pageToken != nil
        return result
    }

    private func eventDTO(_ event: Event, calendar: GoogleCalendarDTO) -> GoogleCalendarEventDTO? {
        guard let startsAt = event.start.dateTime ?? event.start.date, let endsAt = event.end.dateTime ?? event.end.date else { return nil }
        return GoogleCalendarEventDTO(
            id: "\(calendar.id):\(event.id)", calendarID: calendar.id, calendarSummary: calendar.summary, calendarColor: calendar.backgroundColor,
            title: event.summary?.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty ?? "Без названия", startsAt: startsAt, endsAt: endsAt,
            isAllDay: event.start.dateTime == nil, description: event.description?.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty,
            conferenceLink: event.conferenceData?.entryPoints?.first(where: { $0.entryPointType == "video" })?.uri,
            location: event.location?.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty, htmlLink: event.htmlLink
        )
    }

    private func requestTokens(configuration: Configuration, parameters: [String: String], previousRefreshToken: String?, failure: CalendarError) async throws -> Tokens {
        var request = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = parameters.map { "\(formEncoded($0.key))=\(formEncoded($0.value))" }.sorted().joined(separator: "&").data(using: .utf8)
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            log("Google OAuth token request failed with HTTP \((response as? HTTPURLResponse)?.statusCode ?? 0): \(String(data: data, encoding: .utf8) ?? "")")
            throw failure
        }
        let token = try JSONDecoder().decode(TokenResponse.self, from: data)
        return Tokens(accessToken: token.access_token, refreshToken: token.refresh_token ?? previousRefreshToken, expiresAt: Date().addingTimeInterval(token.expires_in))
    }

    private func googleResponse<T: Decodable>(request: URLRequest, operation: String) async throws -> T {
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw CalendarError.invalidResponse }
        guard (200..<300).contains(http.statusCode) else {
            log("Google Calendar API failed while \(operation): HTTP \(http.statusCode)")
            let detail = (try? JSONDecoder().decode(GoogleAPIErrorResponse.self, from: data))?.error.message
            throw CalendarError.googleAPIError(status: http.statusCode, detail: detail)
        }
        do { return try JSONDecoder().decode(T.self, from: data) }
        catch { log("Google Calendar API returned malformed data while \(operation)"); throw CalendarError.invalidResponse }
    }

    private func authenticatedRequest(url: URL, accessToken: String) -> URLRequest {
        var request = URLRequest(url: url)
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        return request
    }

    private func dayRange(for value: String) throws -> (start: Date, end: Date) {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = Self.kyivTimeZone
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.isLenient = false
        guard let date = formatter.date(from: value), formatter.string(from: date) == value else { throw CalendarError.invalidDate }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = Self.kyivTimeZone
        let start = calendar.startOfDay(for: date)
        return (start, calendar.date(byAdding: .day, value: 1, to: start) ?? start.addingTimeInterval(86_400))
    }

    private func monthRange(for value: String) throws -> (start: Date, end: Date) {
        guard value.count == 7 else {
            throw CalendarError.invalidDate
        }

        let start = try dayRange(for: "\(value)-01").start

        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = Self.kyivTimeZone

        guard let end = calendar.date(
            byAdding: .month,
            value: 1,
            to: start
        ) else {
            throw CalendarError.invalidDate
        }

        return (start, end)
    }

    private func rfc3339(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withColonSeparatorInTimeZone]
        // A literal '+' in URLComponents query values is decoded as a space by
        // Google's query parser. UTC's trailing Z is RFC3339 and unambiguous.
        formatter.timeZone = TimeZone(secondsFromGMT: 0)!
        return formatter.string(from: date)
    }

    private var calendarIDPathCharacters: CharacterSet { CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~@")) }
    private func formEncoded(_ value: String) -> String { value.addingPercentEncoding(withAllowedCharacters: CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")) ?? value }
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
    private func log(_ message: String) { print("[GoogleCalendar] \(message)") }

    enum CalendarError: LocalizedError {
        case notConfigured, notConnected, invalidState, authorizationFailed, tokenRefreshFailed, calendarUnavailable, googleAPIError(status: Int, detail: String?), invalidResponse, invalidConfiguration, invalidDate
        var errorDescription: String? {
            switch self {
            case .notConfigured: return "Google Calendar ещё не настроен."
            case .notConnected: return "Google Calendar не подключён или требует повторной авторизации."
            case .invalidState: return "Не удалось подтвердить авторизацию Google."
            case .authorizationFailed: return "Google не выдал доступ к календарю."
            case .tokenRefreshFailed: return "Не удалось обновить доступ Google Calendar. Авторизуйтесь повторно."
            case .calendarUnavailable: return "Выбранный Google Calendar недоступен."
            case let .googleAPIError(status, detail):
                return detail?.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty ?? "Google Calendar API вернул ошибку (HTTP \(status))."
            case .invalidResponse: return "Google Calendar вернул некорректный ответ."
            case .invalidConfiguration: return "Проверьте Client ID, Client Secret и адрес возврата Google."
            case .invalidDate: return "Некорректная дата календаря."
            }
        }
    }
}

private extension String { var nonEmpty: String? { isEmpty ? nil : self } }
