import Foundation
import Hummingbird

struct FolderChoiceDTO: Codable, Sendable, ResponseCodable {
    let title: String
    let path: String
}

struct FolderListDTO: Codable, Sendable, ResponseCodable {
    let folders: [FolderChoiceDTO]
}

/// `path` is nil when the person cancelled the dialog.
struct PickedFolderDTO: Codable, Sendable, ResponseCodable {
    let path: String?
}

struct RevealInput: Decodable, Sendable {
    let path: String
}

/// The few things a web page cannot do on this Mac but the local server can:
/// list the usual folders, ask for one with the system's own dialog, and show
/// something in Finder.
enum SystemFolders {
    static func common(home: URL = FileManager.default.homeDirectoryForCurrentUser) -> [FolderChoiceDTO] {
        let candidates: [(String, String)] = [
            ("Загрузки", "Downloads"), ("Рабочий стол", "Desktop"), ("Изображения", "Pictures"),
            ("Документы", "Documents"), ("Фильмы", "Movies"),
        ]
        return candidates.compactMap { title, name in
            let url = home.appendingPathComponent(name, isDirectory: true)
            var isDirectory: ObjCBool = false
            guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory), isDirectory.boolValue else { return nil }
            return FolderChoiceDTO(title: title, path: url.path)
        }
    }

    /// The system's "choose folder" sheet. Returns nil on cancel.
    static func choose(prompt: String = "Куда сохранить файлы") async -> String? {
        let script = """
        tell current application to activate
        set picked to choose folder with prompt "\(prompt)" default location (path to downloads folder)
        return POSIX path of picked
        """
        return await withCheckedContinuation { continuation in
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
            process.arguments = ["-e", script]
            let output = Pipe()
            process.standardOutput = output
            process.standardError = Pipe()
            process.terminationHandler = { process in
                let data = output.fileHandleForReading.readDataToEndOfFile()
                let text = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
                guard process.terminationStatus == 0, text.isEmpty == false else { continuation.resume(returning: nil); return }
                continuation.resume(returning: text.count > 1 && text.hasSuffix("/") ? String(text.dropLast()) : text)
            }
            do { try process.run() } catch { continuation.resume(returning: nil) }
        }
    }

    /// Shows a file or folder in Finder.
    static func reveal(path: String) throws {
        guard path.hasPrefix("/"), FileManager.default.fileExists(atPath: path) else { throw ChatExportError.invalidFolder }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        process.arguments = ["-R", path]
        try process.run()
    }
}
