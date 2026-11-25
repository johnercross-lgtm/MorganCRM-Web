import Foundation
import EventKit

/// Reads the macOS Calendar (iCloud, Google, Exchange and every other account the
/// user already added in System Settings) through EventKit. No keys, no OAuth, no
/// cloud quota: the system does the syncing.
final class EventKitCalendar {
    static let timeZone = TimeZone(identifier: "Europe/Kyiv") ?? .current

    private let store = EKEventStore()

    private var authorization: EKAuthorizationStatus { EKEventStore.authorizationStatus(for: .event) }

    private var isAllowed: Bool {
        authorization == .fullAccess
    }

    func snapshot() -> CalendarSnapshotDTO {
        if isAllowed { return CalendarSnapshotDTO(configured: true, connected: true, events: [], error: nil) }
        switch authorization {
        case .denied, .restricted:
            return CalendarSnapshotDTO(configured: true, connected: false, events: [], error: CalendarError.denied.localizedDescription)
        default:
            return CalendarSnapshotDTO(configured: true, connected: false, events: [], error: nil)
        }
    }

    /// Shows the system permission prompt (only the first time) and reports the result.
    func requestAccess() -> CalendarSnapshotDTO {
        if !isAllowed {
            let done = DispatchSemaphore(value: 0)
            store.requestFullAccessToEvents { _, _ in done.signal() }
            _ = done.wait(timeout: .now() + 120)
            store.reset()
        }
        return snapshot()
    }

    func calendars() throws -> [CalendarInfoDTO] {
        try requireAccess()
        let primaryID = store.defaultCalendarForNewEvents?.calendarIdentifier
        return store.calendars(for: .event).map {
            CalendarInfoDTO(id: $0.calendarIdentifier, summary: $0.title, primary: $0.calendarIdentifier == primaryID, backgroundColor: Self.hex($0.cgColor), writable: $0.allowsContentModifications)
        }.sorted {
            if $0.primary != $1.primary { return $0.primary }
            return $0.summary.localizedCaseInsensitiveCompare($1.summary) == .orderedAscending
        }
    }

    /// `date` is a day (`yyyy-MM-dd`) or a month (`yyyy-MM`); `calendarID` is `all` or one calendar.
    func events(date: String, calendarID: String) throws -> CalendarAgendaDTO {
        try requireAccess()
        let range = date.count == 7 ? try Self.monthRange(date) : try Self.dayRange(date)
        let all = store.calendars(for: .event)
        let selected = calendarID == "all" ? all : all.filter { $0.calendarIdentifier == calendarID }
        guard !selected.isEmpty else { throw CalendarError.calendarUnavailable }

        let predicate = store.predicateForEvents(withStart: range.start, end: range.end, calendars: selected)
        var result = store.events(matching: predicate).map(Self.dto)
        result.sort {
            if $0.isAllDay != $1.isAllDay { return $0.isAllDay }
            if $0.startsAt != $1.startsAt { return $0.startsAt < $1.startsAt }
            return $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending
        }
        return CalendarAgendaDTO(date: date, calendarID: calendarID, events: result)
    }

    // MARK: - Changes

    func create(_ input: CalendarEventInput) throws -> CalendarEventDTO {
        try requireAccess()
        guard let title = input.title?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty else { throw CalendarError.invalidEvent }
        let calendar = input.calendarID.flatMap { store.calendar(withIdentifier: $0) } ?? store.defaultCalendarForNewEvents
        guard let calendar, calendar.allowsContentModifications else { throw CalendarError.readOnly }
        let event = EKEvent(eventStore: store)
        event.calendar = calendar
        try apply(input, to: event, requireDates: true)
        do { try store.save(event, span: .thisEvent, commit: true) } catch { throw CalendarError.message(error.localizedDescription) }
        return Self.dto(event)
    }

    func update(_ input: CalendarEventInput) throws -> CalendarEventDTO {
        try requireAccess()
        let event = try find(input)
        guard event.calendar?.allowsContentModifications == true else { throw CalendarError.readOnly }
        if let id = input.calendarID, id != event.calendar.calendarIdentifier, let target = store.calendar(withIdentifier: id), target.allowsContentModifications {
            event.calendar = target
        }
        try apply(input, to: event, requireDates: false)
        do { try store.save(event, span: input.span == "future" ? .futureEvents : .thisEvent, commit: true) } catch { throw CalendarError.message(error.localizedDescription) }
        return Self.dto(event)
    }

    func delete(_ input: CalendarEventInput) throws {
        try requireAccess()
        let event = try find(input)
        guard event.calendar?.allowsContentModifications == true else { throw CalendarError.readOnly }
        do { try store.remove(event, span: input.span == "future" ? .futureEvents : .thisEvent, commit: true) } catch { throw CalendarError.message(error.localizedDescription) }
    }

    private func apply(_ input: CalendarEventInput, to event: EKEvent, requireDates: Bool) throws {
        if let title = input.title?.trimmingCharacters(in: .whitespacesAndNewlines) {
            guard !title.isEmpty else { throw CalendarError.invalidEvent }
            event.title = title
        }
        if let location = input.location { event.location = location.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty }
        if let notes = input.notes { event.notes = notes.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty }
        let allDay = input.isAllDay ?? event.isAllDay
        if input.startsAt != nil || input.endsAt != nil || input.isAllDay != nil || requireDates {
            guard let startText = input.startsAt ?? (requireDates ? nil : Self.iso(event.startDate, allDay: allDay)),
                  let endText = input.endsAt ?? (requireDates ? nil : Self.iso(event.endDate, allDay: allDay)),
                  let start = Self.parse(startText, allDay: allDay), let end = Self.parse(endText, allDay: allDay) else { throw CalendarError.invalidDate }
            event.isAllDay = allDay
            if allDay {
                var calendar = Calendar(identifier: .gregorian)
                calendar.timeZone = .current
                event.startDate = calendar.startOfDay(for: start)
                let endDay = calendar.startOfDay(for: max(start, end))
                event.endDate = calendar.date(byAdding: .second, value: 86_399, to: endDay) ?? endDay
            } else {
                guard end > start else { throw CalendarError.invalidEvent }
                event.startDate = start
                event.endDate = end
            }
        }
    }

    /// The occurrence a request is about: same identifier, starting at `occurrence`.
    private func find(_ input: CalendarEventInput) throws -> EKEvent {
        guard let identifier = input.eventIdentifier, !identifier.isEmpty else { throw CalendarError.invalidEvent }
        let probe = input.occurrence.flatMap { Self.parse($0, allDay: !$0.contains("T")) }
        if let probe {
            let predicate = store.predicateForEvents(withStart: probe.addingTimeInterval(-86_400), end: probe.addingTimeInterval(2 * 86_400), calendars: nil)
            let matches = store.events(matching: predicate).filter { $0.eventIdentifier == identifier }
            if let exact = matches.min(by: { abs($0.startDate.timeIntervalSince(probe)) < abs($1.startDate.timeIntervalSince(probe)) }) { return exact }
        }
        guard let event = store.event(withIdentifier: identifier) else { throw CalendarError.eventNotFound }
        return event
    }

    private static func parse(_ text: String, allDay: Bool) -> Date? {
        if allDay || !text.contains("T") {
            let formatter = DateFormatter()
            formatter.calendar = Calendar(identifier: .gregorian)
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = .current
            formatter.dateFormat = "yyyy-MM-dd"
            return formatter.date(from: String(text.prefix(10)))
        }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        if let date = formatter.date(from: text) { return date }
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.date(from: text)
    }

    private func requireAccess() throws {
        guard isAllowed else {
            throw (authorization == .denied || authorization == .restricted) ? CalendarError.denied : CalendarError.notConnected
        }
    }

    // MARK: - Mapping

    private static func dto(_ event: EKEvent) -> CalendarEventDTO {
        let calendar = event.calendar
        let link = event.url?.absoluteString
        let notes = event.notes?.trimmingCharacters(in: .whitespacesAndNewlines)
        // Conference links live in the URL, the notes or the location, depending on the account.
        let conference = [link, notes, event.location].compactMap { $0 }.lazy.compactMap(firstMeetingURL).first
        return CalendarEventDTO(
            id: "\(calendar?.calendarIdentifier ?? ""):\(event.eventIdentifier ?? UUID().uuidString):\(Int(event.startDate.timeIntervalSince1970))",
            calendarID: calendar?.calendarIdentifier ?? "",
            calendarSummary: calendar?.title ?? "Календарь",
            calendarColor: calendar.flatMap { hex($0.cgColor) },
            title: event.title?.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty ?? "Без названия",
            startsAt: iso(event.startDate, allDay: event.isAllDay),
            endsAt: iso(event.endDate, allDay: event.isAllDay),
            isAllDay: event.isAllDay,
            description: notes?.nonEmpty,
            conferenceLink: conference,
            location: event.location?.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty,
            htmlLink: link?.nonEmpty,
            eventIdentifier: event.eventIdentifier ?? "",
            recurring: event.hasRecurrenceRules || event.isDetached,
            writable: calendar?.allowsContentModifications ?? false
        )
    }

    private static func firstMeetingURL(_ text: String) -> String? {
        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return nil }
        let range = NSRange(text.startIndex..., in: text)
        for match in detector.matches(in: text, range: range) {
            guard let url = match.url, let host = url.host?.lowercased(), url.scheme?.hasPrefix("http") == true else { continue }
            if ["meet.google.com", "zoom.us", "teams.microsoft.com", "teams.live.com", "whereby.com", "webex.com"].contains(where: { host == $0 || host.hasSuffix(".\($0)") }) {
                return url.absoluteString
            }
        }
        return nil
    }

    /// All-day events are floating dates in EventKit; keep them as a plain date so
    /// they never slide onto a neighbouring day when the time zone changes.
    private static func iso(_ date: Date, allDay: Bool) -> String {
        if allDay {
            let formatter = DateFormatter()
            formatter.calendar = Calendar(identifier: .gregorian)
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = .current
            formatter.dateFormat = "yyyy-MM-dd"
            return formatter.string(from: date)
        }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        return formatter.string(from: date)
    }

    private static func hex(_ color: CGColor?) -> String? {
        guard let rgb = color?.converted(to: CGColorSpace(name: CGColorSpace.sRGB)!, intent: .defaultIntent, options: nil),
              let c = rgb.components, c.count >= 3 else { return nil }
        func byte(_ v: CGFloat) -> Int { max(0, min(255, Int((v * 255).rounded()))) }
        return String(format: "#%02x%02x%02x", byte(c[0]), byte(c[1]), byte(c[2]))
    }

    private static func dayRange(_ value: String) throws -> (start: Date, end: Date) {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZone
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.isLenient = false
        guard let date = formatter.date(from: value), formatter.string(from: date) == value else { throw CalendarError.invalidDate }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let start = calendar.startOfDay(for: date)
        return (start, calendar.date(byAdding: .day, value: 1, to: start) ?? start.addingTimeInterval(86_400))
    }

    private static func monthRange(_ value: String) throws -> (start: Date, end: Date) {
        let start = try dayRange("\(value)-01").start
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        guard let end = calendar.date(byAdding: .month, value: 1, to: start) else { throw CalendarError.invalidDate }
        return (start, end)
    }

    enum CalendarError: LocalizedError {
        case notConnected, denied, calendarUnavailable, invalidDate, invalidEvent, readOnly, eventNotFound, message(String)
        var errorDescription: String? {
            switch self {
            case .notConnected: return "Доступ к календарю macOS ещё не выдан."
            case .denied: return "Доступ к Календарю запрещён. Включите его в Настройки macOS → Конфиденциальность и безопасность → Календари."
            case .calendarUnavailable: return "Выбранный календарь недоступен."
            case .invalidDate: return "Некорректная дата календаря."
            case .invalidEvent: return "Проверьте название и время события: конец должен быть позже начала."
            case .readOnly: return "Этот календарь только для чтения. Выберите другой."
            case .eventNotFound: return "Событие не найдено: возможно, его уже изменили или удалили."
            case let .message(text): return text
            }
        }
    }
}

private extension String { var nonEmpty: String? { isEmpty ? nil : self } }
