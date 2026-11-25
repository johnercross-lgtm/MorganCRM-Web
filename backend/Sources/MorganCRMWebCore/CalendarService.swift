import Foundation

/// Reads the macOS Calendar through a small helper app (`CalendarHelper.app`).
/// A command-line server cannot get the system Calendar prompt, an app of its own can:
/// the helper owns the permission and prints JSON for each request. The helper is
/// built next to the server binary by `scripts/dev.mjs`.
actor CalendarService {
    private struct Failure: Decodable { let error: String }

    private var helperURL: URL? {
        if let override = ProcessInfo.processInfo.environment["MORGANCRM_CALENDAR_HELPER"], !override.isEmpty {
            return URL(fileURLWithPath: override)
        }
        // .../backend/.build/debug/MorganCRMWebServer (a symlink into .build/<triple>/debug)
        // -> .../backend/.build/CalendarHelper.app. Try both spellings of the path.
        let raw = URL(fileURLWithPath: CommandLine.arguments[0])
        for binary in [raw, raw.resolvingSymlinksInPath()] {
            var directory = binary.deletingLastPathComponent()
            for _ in 0..<3 {
                let candidate = directory.appendingPathComponent("CalendarHelper.app")
                if FileManager.default.fileExists(atPath: candidate.path) { return candidate }
                directory = directory.deletingLastPathComponent()
            }
        }
        return nil
    }

    func snapshot() async -> CalendarSnapshotDTO {
        await fetch(["status"], timeout: 15, as: CalendarSnapshotDTO.self, fallback: { message in
            CalendarSnapshotDTO(configured: true, connected: false, events: [], error: message)
        })
    }

    /// Shows the system permission prompt (the first time only).
    func requestAccess() async -> CalendarSnapshotDTO {
        await fetch(["connect"], timeout: 150, as: CalendarSnapshotDTO.self, fallback: { message in
            CalendarSnapshotDTO(configured: true, connected: false, events: [], error: message)
        })
    }

    func calendars() async throws -> [CalendarInfoDTO] {
        try await run(["calendars"], timeout: 20, as: [CalendarInfoDTO].self)
    }

    func events(date: String, calendarID: String) async throws -> CalendarAgendaDTO {
        try await run(["events", date, calendarID], timeout: 30, as: CalendarAgendaDTO.self)
    }

    func createEvent(_ input: CalendarEventInput) async throws -> CalendarEventDTO {
        try await run(["create"], input: input, timeout: 30, as: CalendarEventDTO.self)
    }

    func updateEvent(_ input: CalendarEventInput) async throws -> CalendarEventDTO {
        try await run(["update"], input: input, timeout: 30, as: CalendarEventDTO.self)
    }

    func deleteEvent(_ input: CalendarEventInput) async throws {
        _ = try await run(["delete"], input: input, timeout: 30, as: CalendarAckDTO.self)
    }

    private func fetch<T: Decodable>(_ arguments: [String], timeout: TimeInterval, as type: T.Type, fallback: (String) -> T) async -> T {
        do { return try await run(arguments, timeout: timeout, as: type) }
        catch { return fallback(error.localizedDescription) }
    }

    private func run<T: Decodable>(_ arguments: [String], input: CalendarEventInput? = nil, timeout: TimeInterval, as type: T.Type) async throws -> T {
        guard let helper = helperURL else { throw CalendarError.helperMissing }
        let output = FileManager.default.temporaryDirectory.appendingPathComponent("morgancrm-calendar-\(UUID().uuidString).json")
        let inputFile = FileManager.default.temporaryDirectory.appendingPathComponent("morgancrm-calendar-\(UUID().uuidString)-in.json")
        defer { try? FileManager.default.removeItem(at: output); try? FileManager.default.removeItem(at: inputFile) }
        var extra: [String] = []
        if let input {
            try JSONEncoder().encode(input).write(to: inputFile, options: .atomic)
            extra = ["--in", inputFile.path]
        }

        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        // -n: a fresh instance per call; -W: wait until it exits.
        process.arguments = ["-n", "-W", "-g", "-a", helper.path, "--args", "--out", output.path] + extra + arguments
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        do { try process.run() } catch { throw CalendarError.helperFailed }

        let deadline = Date().addingTimeInterval(timeout)
        while process.isRunning {
            if Date() > deadline { process.terminate(); throw CalendarError.timeout }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        guard let data = try? Data(contentsOf: output) else { throw CalendarError.helperFailed }
        if let failure = try? JSONDecoder().decode(Failure.self, from: data) { throw CalendarError.message(failure.error) }
        do { return try JSONDecoder().decode(T.self, from: data) } catch { throw CalendarError.helperFailed }
    }

    enum CalendarError: LocalizedError {
        case helperMissing, helperFailed, timeout, message(String)
        var errorDescription: String? {
            switch self {
            case .helperMissing: return "Помощник календаря не собран. Перезапустите Morgan CRM через launcher."
            case .helperFailed: return "Не удалось связаться с календарём macOS."
            case .timeout: return "Календарь macOS не ответил вовремя."
            case let .message(text): return text
            }
        }
    }
}
