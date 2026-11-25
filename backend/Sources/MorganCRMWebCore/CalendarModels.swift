import Foundation

struct CalendarInfoDTO: Codable, Identifiable, Sendable {
    let id: String
    let summary: String
    let primary: Bool
    let backgroundColor: String?
    /// False for subscribed and read-only calendars (birthdays, holidays…).
    let writable: Bool
}

struct CalendarEventDTO: Codable, Identifiable, Sendable {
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
    /// EventKit identifier: shared by all occurrences of a repeating event.
    let eventIdentifier: String
    let recurring: Bool
    let writable: Bool
}

struct CalendarAgendaDTO: Codable, Sendable {
    let date: String
    let calendarID: String
    let events: [CalendarEventDTO]
}

struct CalendarSnapshotDTO: Codable, Sendable {
    /// Always true on macOS: nothing to set up, the system Calendar is the source.
    let configured: Bool
    /// The user has allowed this app to read the Calendar.
    let connected: Bool
    let events: [CalendarEventDTO]
    let error: String?
}

/// Create / change / delete request. `occurrence` is the `startsAt` of the occurrence
/// being changed (a repeating event has many); `span` is `this` or `future`.
struct CalendarEventInput: Codable, Sendable {
    var calendarID: String?
    var title: String?
    var startsAt: String?
    var endsAt: String?
    var isAllDay: Bool?
    var location: String?
    var notes: String?
    var eventIdentifier: String?
    var occurrence: String?
    var span: String?
}

struct CalendarAckDTO: Codable, Sendable { let status: String }
