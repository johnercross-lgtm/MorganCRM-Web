import Foundation

struct CalendarInfoDTO: Codable, Identifiable, Sendable {
    let id: String
    let summary: String
    let primary: Bool
    let backgroundColor: String?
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
