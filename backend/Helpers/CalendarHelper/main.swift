import Foundation

// MorganCRM calendar helper. A tiny app of its own, so macOS can ask the user for
// Calendar access in its name (a command-line server cannot get that prompt).
// Usage: CalendarHelper --out FILE status|connect|calendars|events DATE CALENDAR_ID
let arguments = Array(CommandLine.arguments.dropFirst())
guard let outIndex = arguments.firstIndex(of: "--out"), outIndex + 1 < arguments.count else { exit(2) }
let outURL = URL(fileURLWithPath: arguments[outIndex + 1])
let rest = Array(arguments[(outIndex + 2)...])

func write(_ object: Encodable) {
    let encoder = JSONEncoder()
    guard let data = try? encoder.encode(AnyEncodable(object)) else { exit(3) }
    try? data.write(to: outURL, options: .atomic)
}
struct AnyEncodable: Encodable {
    let value: Encodable
    init(_ value: Encodable) { self.value = value }
    func encode(to encoder: Encoder) throws { try value.encode(to: encoder) }
}
struct Failure: Encodable { let error: String }

let calendar = EventKitCalendar()
switch rest.first ?? "" {
case "status": write(calendar.snapshot())
case "connect": write(calendar.requestAccess())
case "calendars":
    do { write(try calendar.calendars()) } catch { write(Failure(error: error.localizedDescription)) }
case "events":
    guard rest.count >= 3 else { write(Failure(error: "Некорректный запрос.")); exit(0) }
    do { write(try calendar.events(date: rest[1], calendarID: rest[2])) } catch { write(Failure(error: error.localizedDescription)) }
default: write(Failure(error: "Неизвестная команда."))
}
