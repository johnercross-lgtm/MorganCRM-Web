import Foundation
import Hummingbird
import NIOCore

extension ChatExportJobDTO: ResponseCodable {}

// MARK: - Request and progress

enum ChatExportFormat: String, Codable, Sendable, CaseIterable {
    case html, txt, json, csv

    var fileExtension: String { rawValue }

    var mimeType: String {
        switch self {
        case .html: "text/html; charset=utf-8"
        case .txt: "text/plain; charset=utf-8"
        case .json: "application/json"
        case .csv: "text/csv; charset=utf-8"
        }
    }
}

struct ChatExportInput: Decodable, Sendable {
    var format: ChatExportFormat = .html
    var from: Date?
    var to: Date?
    /// The newest N messages.
    var limit: Int?
    /// Exactly these messages (a selection).
    var messageIDs: [String]?
    /// Download photos, videos and files too; the export becomes a ZIP.
    var includeMedia: Bool?
    /// Only the files of the messages: no text, no HTML — just the photos,
    /// videos and documents themselves.
    var filesOnly: Bool?
    /// With `filesOnly`: which kinds to take — `photo`, `video`, `audio`, `document`. Empty means all.
    var kinds: [String]?
    /// With `filesOnly`: an absolute folder on this Mac to put the files into,
    /// instead of handing them to the browser.
    var saveTo: String?
    /// With `saveTo`: put the files into a subfolder named after the chat.
    var subfolder: Bool?

    private enum CodingKeys: String, CodingKey {
        case format, from, to, limit, messageIDs, includeMedia, filesOnly, kinds, saveTo, subfolder
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        format = try values.decodeIfPresent(ChatExportFormat.self, forKey: .format) ?? .html
        from = try values.decodeIfPresent(Date.self, forKey: .from)
        to = try values.decodeIfPresent(Date.self, forKey: .to)
        limit = try values.decodeIfPresent(Int.self, forKey: .limit)
        messageIDs = try values.decodeIfPresent([String].self, forKey: .messageIDs)
        includeMedia = try values.decodeIfPresent(Bool.self, forKey: .includeMedia)
        filesOnly = try values.decodeIfPresent(Bool.self, forKey: .filesOnly)
        kinds = try values.decodeIfPresent([String].self, forKey: .kinds)
        saveTo = try values.decodeIfPresent(String.self, forKey: .saveTo)
        subfolder = try values.decodeIfPresent(Bool.self, forKey: .subfolder)
    }

    init(format: ChatExportFormat = .html) { self.format = format }
}

struct ChatExportJobDTO: Codable, Sendable {
    let id: String
    let chatID: String
    /// `running`, `done`, `failed` or `cancelled`.
    var state: String
    /// `messages`, `media`, `packing` or `done`.
    var phase: String
    var fetched: Int
    var mediaTotal: Int
    var mediaDone: Int
    var mediaFailed: Int
    var fileName: String?
    var byteSize: Int?
    var error: String?
    /// Files-only export saved straight into a folder: where, and how many.
    var savedTo: String?
    var fileCount: Int?
}

// MARK: - Jobs

/// Long exports run here, off the request: the browser starts one, polls its
/// progress, then downloads the file. One folder per job in the temporary
/// directory; folders older than a day are cleared on the next start.
actor ChatExportService {
    private struct Job {
        var dto: ChatExportJobDTO
        var task: Task<Void, Never>?
        var output: URL?
        var mimeType: String
    }

    private let telegram: TelegramEngine
    private let root: URL
    private var jobs: [String: Job] = [:]

    init(telegram: TelegramEngine, root: URL = FileManager.default.temporaryDirectory.appendingPathComponent("MorganCRM-exports", isDirectory: true)) {
        self.telegram = telegram
        self.root = root
    }

    func start(chatID: Int64, input: ChatExportInput) throws -> ChatExportJobDTO {
        if let from = input.from, let to = input.to, from > to {
            throw ChatExportError.invalidRange
        }
        if let limit = input.limit, limit <= 0 { throw ChatExportError.invalidRange }
        if let target = input.saveTo {
            guard input.filesOnly == true else { throw ChatExportError.invalidFolder }
            try ChatExportFiles.validateFolder(target)
        }
        removeStaleFolders()
        let id = UUID().uuidString.lowercased()
        let dto = ChatExportJobDTO(id: id, chatID: String(chatID), state: "running", phase: "messages",
                                   fetched: 0, mediaTotal: 0, mediaDone: 0, mediaFailed: 0)
        jobs[id] = Job(dto: dto, task: nil, output: nil, mimeType: input.format.mimeType)
        let task = Task { [weak self] in guard let self else { return }; await self.run(id: id, chatID: chatID, input: input) }
        jobs[id]?.task = task
        return dto
    }

    func status(id: String) throws -> ChatExportJobDTO {
        guard let job = jobs[id] else { throw ChatExportError.notFound }
        return job.dto
    }

    func cancel(id: String) {
        guard var job = jobs[id], job.dto.state == "running" else { return }
        job.task?.cancel()
        job.dto.state = "cancelled"
        jobs[id] = job
    }

    func output(id: String) throws -> (url: URL, fileName: String, mimeType: String) {
        guard let job = jobs[id], job.dto.state == "done", let url = job.output, let name = job.dto.fileName else {
            throw ChatExportError.notReady
        }
        return (url, name, job.mimeType)
    }

    private func update(_ id: String, _ change: (inout ChatExportJobDTO) -> Void) {
        guard var job = jobs[id], job.dto.state == "running" else { return }
        change(&job.dto)
        jobs[id] = job
    }

    private func run(id: String, chatID: Int64, input: ChatExportInput) async {
        let folder = root.appendingPathComponent(id, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let ids = input.messageIDs?.compactMap(Int64.init)
            let export = try await telegram.exportHistory(
                chatID: chatID, from: input.from, to: input.to, limit: input.limit, messageIDs: ids
            ) { [weak self] count in await self?.update(id) { $0.fetched = count } }
            try Task.checkCancellation()

            let base = ChatExportRenderer.baseName(chatTitle: export.chatTitle, messages: export.messages)
            if input.filesOnly == true {
                try await runFilesOnly(id: id, folder: folder, base: base, input: input, messages: export.messages)
                return
            }
            var mediaPaths: [String: String] = [:]
            let includeMedia = input.includeMedia == true
            let packageFolder = folder.appendingPathComponent(base, isDirectory: true)

            if includeMedia {
                let files = export.messages.compactMap { message -> String? in message.media?.fileID }
                let unique = Array(NSOrderedSet(array: files)) as? [String] ?? files
                update(id) { $0.phase = "media"; $0.mediaTotal = unique.count }
                let mediaFolder = packageFolder.appendingPathComponent("media", isDirectory: true)
                try FileManager.default.createDirectory(at: mediaFolder, withIntermediateDirectories: true)
                var usedNames = Set<String>()
                for fileID in unique {
                    try Task.checkCancellation()
                    do {
                        guard let numeric = Int64(fileID) else { throw ChatExportError.notFound }
                        let file = try await telegram.exportMediaFile(fileID: numeric)
                        let name = ChatExportRenderer.uniqueFileName(file.fileName, used: &usedNames)
                        try FileManager.default.copyItem(at: file.url, to: mediaFolder.appendingPathComponent(name))
                        mediaPaths[fileID] = "media/\(name)"
                        update(id) { $0.mediaDone += 1 }
                    } catch is CancellationError {
                        throw CancellationError()
                    } catch {
                        // One missing file must not cost the whole export.
                        update(id) { $0.mediaDone += 1; $0.mediaFailed += 1 }
                    }
                }
            }

            let content = ChatExportRenderer.render(
                input.format, chatTitle: export.chatTitle, chatID: String(chatID), messages: export.messages, media: mediaPaths
            )
            let fileName: String
            let output: URL
            if includeMedia {
                update(id) { $0.phase = "packing" }
                try content.write(to: packageFolder.appendingPathComponent("messages.\(input.format.fileExtension)"), atomically: true, encoding: .utf8)
                fileName = "\(base).zip"
                output = folder.appendingPathComponent(fileName)
                try Self.zip(packageFolder, to: output)
                jobs[id]?.mimeType = "application/zip"
            } else {
                fileName = "\(base).\(input.format.fileExtension)"
                output = folder.appendingPathComponent(fileName)
                try content.write(to: output, atomically: true, encoding: .utf8)
            }
            try Task.checkCancellation()
            let size = (try? FileManager.default.attributesOfItem(atPath: output.path)[.size] as? NSNumber)?.intValue
            update(id) {
                $0.phase = "done"
                $0.fileName = fileName
                $0.byteSize = size
                $0.fetched = export.messages.count
            }
            finish(id, output: output)
        } catch is CancellationError {
            try? FileManager.default.removeItem(at: folder)
        } catch {
            try? FileManager.default.removeItem(at: folder)
            if var job = jobs[id], job.dto.state == "running" {
                job.dto.state = "failed"
                job.dto.error = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
                jobs[id] = job
            }
        }
    }

    /// Marks a job done. One copy out, one write back: reading `jobs[id]` while
    /// writing it in the same statement is an exclusivity violation, and Swift
    /// aborts the whole server for it.
    private func finish(_ id: String, output: URL?) {
        guard var job = jobs[id] else { return }
        job.output = output
        if job.dto.state == "running" { job.dto.state = "done" }
        jobs[id] = job
    }

    /// Photos, videos and documents of the chosen messages, and nothing else.
    private func runFilesOnly(id: String, folder: URL, base: String, input: ChatExportInput, messages: [MessageDTO]) async throws {
        let wanted = Set((input.kinds ?? []).map { $0.lowercased() })
        let files = messages.compactMap { message -> String? in
            guard let media = message.media, let fileID = media.fileID, let group = ChatExportFiles.group(of: media.kind) else { return nil }
            return wanted.isEmpty || wanted.contains(group) ? fileID : nil
        }
        let unique = Array(NSOrderedSet(array: files)) as? [String] ?? files
        guard unique.isEmpty == false else { throw ChatExportError.noFiles }
        update(id) { $0.phase = "media"; $0.mediaTotal = unique.count }

        let staging = folder.appendingPathComponent(base, isDirectory: true)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        var used = Set<String>()
        var names: [String] = []
        for fileID in unique {
            try Task.checkCancellation()
            do {
                guard let numeric = Int64(fileID) else { throw ChatExportError.notFound }
                let file = try await telegram.exportMediaFile(fileID: numeric)
                let name = ChatExportRenderer.uniqueFileName(file.fileName, used: &used)
                try FileManager.default.copyItem(at: file.url, to: staging.appendingPathComponent(name))
                names.append(name)
                update(id) { $0.mediaDone += 1 }
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                update(id) { $0.mediaDone += 1; $0.mediaFailed += 1 }
            }
        }
        guard names.isEmpty == false else { throw ChatExportError.noFiles }
        try Task.checkCancellation()

        if let target = input.saveTo {
            // Straight into the folder the person chose, never over an existing file.
            var destination = URL(fileURLWithPath: target, isDirectory: true)
            if input.subfolder == true { destination.appendPathComponent(base, isDirectory: true) }
            try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
            for name in names {
                let source = staging.appendingPathComponent(name)
                try FileManager.default.moveItem(at: source, to: ChatExportFiles.freeDestination(for: name, in: destination))
            }
            try? FileManager.default.removeItem(at: folder)
            update(id) { $0.phase = "done"; $0.savedTo = destination.path; $0.fileCount = names.count }
            finish(id, output: nil)
            return
        }

        // For the browser: the file itself when there is one, a ZIP of them otherwise.
        let output: URL
        let fileName: String
        if names.count == 1 {
            fileName = names[0]
            output = staging.appendingPathComponent(fileName)
            jobs[id]?.mimeType = ChatExportFiles.mimeType(forFileName: fileName)
        } else {
            update(id) { $0.phase = "packing" }
            fileName = "\(base).zip"
            output = folder.appendingPathComponent(fileName)
            try Self.zip(staging, to: output)
            jobs[id]?.mimeType = "application/zip"
        }
        let size = (try? FileManager.default.attributesOfItem(atPath: output.path)[.size] as? NSNumber)?.intValue
        update(id) { $0.phase = "done"; $0.fileName = fileName; $0.byteSize = size; $0.fileCount = names.count }
        finish(id, output: output)
    }

    private func removeStaleFolders() {
        let limit = Date().addingTimeInterval(-24 * 60 * 60)
        let items = (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        for item in items {
            let modified = (try? item.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            if modified < limit { try? FileManager.default.removeItem(at: item) }
        }
    }

    private static func zip(_ folder: URL, to output: URL) throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
        process.arguments = ["-c", "-k", "--sequesterRsrc", "--keepParent", folder.path, output.path]
        try process.run()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else { throw ChatExportError.packingFailed }
    }
}

enum ChatExportError: Error, LocalizedError {
    case invalidRange, notFound, notReady, packingFailed, noFiles, invalidFolder

    var errorDescription: String? {
        switch self {
        case .invalidRange: "Проверьте период: начало позже конца или пустое количество."
        case .notFound: "Такой выгрузки нет — возможно, сервер перезапускался."
        case .notReady: "Выгрузка ещё не готова."
        case .packingFailed: "Не удалось упаковать архив."
        case .noFiles: "В этих сообщениях нет файлов нужного вида — или они не скачались."
        case .invalidFolder: "Эта папка недоступна. Выберите другую."
        }
    }
}

// MARK: - Files only

enum ChatExportFiles {
    /// `photo`, `video`, `audio` or `document`; stickers are not files a person asks for.
    static func group(of kind: String) -> String? {
        let value = kind.lowercased()
        if value.contains("sticker") { return nil }
        if value.contains("photo") { return "photo" }
        if value.contains("video") || value.contains("animation") { return "video" }
        if value.contains("voice") || value.contains("audio") { return "audio" }
        return "document"
    }

    static func validateFolder(_ path: String) throws {
        var isDirectory: ObjCBool = false
        guard path.hasPrefix("/"),
              FileManager.default.fileExists(atPath: path, isDirectory: &isDirectory), isDirectory.boolValue,
              FileManager.default.isWritableFile(atPath: path)
        else { throw ChatExportError.invalidFolder }
    }

    /// `name`, or `name 2.ext`, `name 3.ext`… — whichever is not taken in `folder`.
    static func freeDestination(for name: String, in folder: URL) -> URL {
        let candidate = folder.appendingPathComponent(name)
        guard FileManager.default.fileExists(atPath: candidate.path) else { return candidate }
        let stem = (name as NSString).deletingPathExtension
        let ext = (name as NSString).pathExtension
        var index = 2
        while true {
            let next = folder.appendingPathComponent(ext.isEmpty ? "\(stem) \(index)" : "\(stem) \(index).\(ext)")
            if FileManager.default.fileExists(atPath: next.path) == false { return next }
            index += 1
        }
    }

    static func mimeType(forFileName name: String) -> String {
        switch (name as NSString).pathExtension.lowercased() {
        case "jpg", "jpeg": "image/jpeg"
        case "png": "image/png"
        case "gif": "image/gif"
        case "webp": "image/webp"
        case "heic": "image/heic"
        case "mp4", "m4v": "video/mp4"
        case "mov": "video/quicktime"
        case "mp3": "audio/mpeg"
        case "ogg", "oga", "opus": "audio/ogg"
        case "m4a": "audio/mp4"
        case "pdf": "application/pdf"
        case "txt": "text/plain; charset=utf-8"
        case "zip": "application/zip"
        default: "application/octet-stream"
        }
    }
}

// MARK: - Rendering

enum ChatExportRenderer {
    static func render(_ format: ChatExportFormat, chatTitle: String, chatID: String, messages: [MessageDTO], media: [String: String]) -> String {
        switch format {
        case .html: html(chatTitle: chatTitle, messages: messages, media: media)
        case .txt: text(chatTitle: chatTitle, messages: messages, media: media)
        case .json: json(chatTitle: chatTitle, chatID: chatID, messages: messages, media: media)
        case .csv: csv(messages: messages, media: media)
        }
    }

    private static let dateTime: DateFormatter = formatter("dd.MM.yyyy HH:mm")
    private static let time: DateFormatter = formatter("HH:mm")
    private static let day: DateFormatter = formatter("d MMMM yyyy, EEEE")
    private static let stamp: DateFormatter = formatter("yyyy-MM-dd")

    private static func formatter(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "ru_RU")
        formatter.dateFormat = format
        return formatter
    }

    static func sender(_ message: MessageDTO) -> String {
        message.isOutgoing ? "Вы" : (message.senderName?.isEmpty == false ? message.senderName! : "Собеседник")
    }

    static func mediaLabel(_ media: MediaDTO) -> String {
        let kind: String
        switch media.kind.lowercased() {
        case let value where value.contains("photo"): kind = "Фото"
        case let value where value.contains("videonote"): kind = "Видеокружок"
        case let value where value.contains("video"): kind = "Видео"
        case let value where value.contains("voice"): kind = "Голосовое"
        case let value where value.contains("audio"): kind = "Аудио"
        case let value where value.contains("sticker"): kind = "Стикер"
        default: kind = "Файл"
        }
        if let name = media.name, name.isEmpty == false, name != "Telegram media" { return "\(kind): \(name)" }
        return kind
    }

    /// `Иван Петров — история 2026-11-06` (the period's last day), safe for any file system.
    static func baseName(chatTitle: String, messages: [MessageDTO]) -> String {
        let cleaned = chatTitle
            .components(separatedBy: CharacterSet(charactersIn: "/\\:*?\"<>|\n\r\t"))
            .joined(separator: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let title = String((cleaned.isEmpty ? "Чат" : cleaned).prefix(80))
        return "\(title) — история \(stamp.string(from: messages.last?.date ?? Date()))"
    }

    static func uniqueFileName(_ name: String, used: inout Set<String>) -> String {
        let cleaned = name.components(separatedBy: CharacterSet(charactersIn: "/\\:")).joined(separator: "_")
        let safe = cleaned.isEmpty ? "file" : cleaned
        var candidate = safe
        var index = 2
        let stem = (safe as NSString).deletingPathExtension
        let ext = (safe as NSString).pathExtension
        while used.contains(candidate.lowercased()) {
            candidate = ext.isEmpty ? "\(stem) (\(index))" : "\(stem) (\(index)).\(ext)"
            index += 1
        }
        used.insert(candidate.lowercased())
        return candidate
    }

    // MARK: Text

    static func text(chatTitle: String, messages: [MessageDTO], media: [String: String]) -> String {
        var lines = ["История чата «\(chatTitle)»", period(messages), "Сообщений: \(messages.count)", ""]
        for message in messages {
            let at = dateTime.string(from: message.date)
            if let service = message.serviceText {
                lines.append("[\(at)] — \(service) —")
                continue
            }
            var head = "[\(at)] \(sender(message))"
            if let forwarded = message.forwardedFrom { head += " (переслано от \(forwarded))" }
            if let reply = message.replyToMessageID { head += " (в ответ на #\(reply))" }
            var body: [String] = []
            if let item = message.media {
                let path = item.fileID.flatMap { media[$0] }
                body.append("[\(mediaLabel(item))\(path.map { " → \($0)" } ?? "")]")
            }
            if message.text.isEmpty == false { body.append(message.text) }
            lines.append("\(head): \(body.joined(separator: "\n"))")
        }
        return lines.joined(separator: "\n") + "\n"
    }

    private static func period(_ messages: [MessageDTO]) -> String {
        guard let first = messages.first, let last = messages.last else { return "Сообщений нет" }
        return "С \(dateTime.string(from: first.date)) по \(dateTime.string(from: last.date))"
    }

    // MARK: CSV

    static func csv(messages: [MessageDTO], media: [String: String]) -> String {
        func cell(_ value: String) -> String { "\"\(value.replacingOccurrences(of: "\"", with: "\"\""))\"" }
        var rows = ["id;Дата;Автор;Исходящее;Текст;Вложение;Файл;Ответ на;Переслано от"]
        for message in messages {
            rows.append([
                message.id,
                dateTime.string(from: message.date),
                message.serviceText == nil ? sender(message) : "",
                message.isOutgoing ? "да" : "нет",
                message.serviceText ?? message.text,
                message.media.map(mediaLabel) ?? "",
                message.media?.fileID.flatMap { media[$0] } ?? "",
                message.replyToMessageID ?? "",
                message.forwardedFrom ?? "",
            ].map(cell).joined(separator: ";"))
        }
        // The BOM makes Excel read Cyrillic correctly; `;` is its separator in ru locales.
        return "\u{FEFF}" + rows.joined(separator: "\r\n") + "\r\n"
    }

    // MARK: JSON

    private struct JSONExport: Encodable {
        struct Item: Encodable {
            let id: String
            let date: Date
            let sender: String?
            let isOutgoing: Bool
            let text: String
            let serviceText: String?
            let forwardedFrom: String?
            let replyToMessageID: String?
            let media: MediaItem?
            let editedAt: Date?
        }

        struct MediaItem: Encodable {
            let kind: String
            let name: String?
            let mimeType: String?
            let file: String?
        }

        let chat: [String: String]
        let exportedAt: Date
        let messages: [Item]
    }

    static func json(chatTitle: String, chatID: String, messages: [MessageDTO], media: [String: String]) -> String {
        let export = JSONExport(
            chat: ["id": chatID, "title": chatTitle],
            exportedAt: Date(),
            messages: messages.map { message in
                JSONExport.Item(
                    id: message.id, date: message.date,
                    sender: message.serviceText == nil ? sender(message) : nil,
                    isOutgoing: message.isOutgoing, text: message.text, serviceText: message.serviceText,
                    forwardedFrom: message.forwardedFrom, replyToMessageID: message.replyToMessageID,
                    media: message.media.map { item in
                        JSONExport.MediaItem(kind: item.kind, name: item.name, mimeType: item.mimeType, file: item.fileID.flatMap { media[$0] })
                    },
                    editedAt: message.editedAt
                )
            }
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        encoder.dateEncodingStrategy = .iso8601
        return (try? encoder.encode(export)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    }

    // MARK: HTML

    static func escape(_ text: String) -> String {
        text.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
    }

    private static let linkPattern = try! NSRegularExpression(pattern: #"https?://[^\s<>"]+"#)

    /// Escaped text with clickable links and kept line breaks.
    static func richText(_ text: String) -> String {
        let escaped = escape(text)
        let range = NSRange(escaped.startIndex..., in: escaped)
        let linked = linkPattern.stringByReplacingMatches(in: escaped, range: range, withTemplate: #"<a href="$0" target="_blank" rel="noopener">$0</a>"#)
        return linked.replacingOccurrences(of: "\n", with: "<br>")
    }

    static func html(chatTitle: String, messages: [MessageDTO], media: [String: String]) -> String {
        let byID = Dictionary(messages.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let calendar = Calendar.current
        var body = ""
        var lastDay: Date?
        var lastSender: String?
        for message in messages {
            let dayStart = calendar.startOfDay(for: message.date)
            if dayStart != lastDay {
                body += "<div class=\"day\"><span>\(escape(day.string(from: message.date)))</span></div>\n"
                lastDay = dayStart
                lastSender = nil
            }
            if let service = message.serviceText {
                body += "<div class=\"service\">\(escape(service)) · \(time.string(from: message.date))</div>\n"
                lastSender = nil
                continue
            }
            let who = sender(message)
            let continues = who == lastSender
            lastSender = who
            var bubble = ""
            if !continues && !message.isOutgoing { bubble += "<div class=\"who\">\(escape(who))</div>" }
            if let forwarded = message.forwardedFrom { bubble += "<div class=\"forwarded\">Переслано от \(escape(forwarded))</div>" }
            if let reply = message.replyToMessageID {
                let quoted = byID[reply]
                let snippet = quoted.map { String(($0.text.isEmpty ? ($0.media.map(mediaLabel) ?? "") : $0.text).prefix(120)) } ?? "сообщение вне выгрузки"
                let target = quoted == nil ? "" : " href=\"#m\(reply)\""
                bubble += "<a class=\"reply\"\(target)><b>\(escape(quoted.map(sender) ?? "Ответ"))</b>\(escape(snippet))</a>"
            }
            if let item = message.media { bubble += mediaHTML(item, path: item.fileID.flatMap { media[$0] }) }
            if message.text.isEmpty == false { bubble += "<div class=\"text\">\(richText(message.text))</div>" }
            let edited = message.editedAt == nil ? "" : "изменено · "
            bubble += "<div class=\"time\" title=\"\(dateTime.string(from: message.date))\">\(edited)\(time.string(from: message.date))</div>"
            body += "<div class=\"msg \(message.isOutgoing ? "out" : "in")\(continues ? " cont" : "")\" id=\"m\(message.id)\"><div class=\"bubble\">\(bubble)</div></div>\n"
        }

        return """
        <!doctype html>
        <html lang="ru">
        <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>\(escape(chatTitle)) — история</title>
        <style>
        :root { color-scheme: light dark; --bg: #f4f5f7; --in: #fff; --out: #dcebff; --ink: #1d1f23; --muted: #7b818a; --line: #e3e6ea; --accent: #2f6fd0; }
        @media (prefers-color-scheme: dark) { :root { --bg: #0f1012; --in: #1c1d20; --out: #213552; --ink: #eceef1; --muted: #8d939c; --line: #26282c; --accent: #7fb0ff; } }
        * { box-sizing: border-box; }
        body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
        header { position: sticky; top: 0; z-index: 2; padding: 14px 20px; border-bottom: 1px solid var(--line); background: color-mix(in srgb, var(--bg) 88%, transparent); backdrop-filter: blur(10px); }
        header h1 { margin: 0; font-size: 17px; }
        header p { margin: 2px 0 0; color: var(--muted); font-size: 12.5px; }
        main { max-width: 760px; margin: 0 auto; padding: 12px 16px 40px; }
        .day { display: flex; justify-content: center; margin: 18px 0 10px; position: sticky; top: 64px; }
        .day span { padding: 3px 11px; border-radius: 999px; background: var(--line); color: var(--muted); font-size: 12px; }
        .service { margin: 8px 0; color: var(--muted); font-size: 12.5px; text-align: center; }
        .msg { display: flex; margin-top: 8px; }
        .msg.cont { margin-top: 2px; }
        .msg.out { justify-content: flex-end; }
        .bubble { max-width: min(560px, 86%); padding: 7px 11px 5px; border-radius: 14px; background: var(--in); box-shadow: 0 1px 1px rgba(0,0,0,.06); overflow-wrap: anywhere; }
        .out .bubble { background: var(--out); }
        .msg:target .bubble { outline: 2px solid var(--accent); }
        .who { margin-bottom: 2px; color: var(--accent); font-size: 13px; font-weight: 600; }
        .forwarded { margin-bottom: 3px; color: var(--muted); font-size: 12px; font-style: italic; }
        .reply { display: block; margin: 2px 0 5px; padding: 3px 8px; border-left: 2px solid var(--accent); border-radius: 4px; background: color-mix(in srgb, var(--accent) 9%, transparent); color: inherit; font-size: 13px; text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .reply b { margin-right: 6px; color: var(--accent); font-weight: 600; }
        .text a { color: var(--accent); }
        .time { margin-top: 2px; color: var(--muted); font-size: 11px; text-align: right; }
        .media { display: block; margin: 3px 0 4px; }
        img.media, video.media { max-width: 100%; max-height: 420px; border-radius: 10px; }
        audio.media { width: 260px; max-width: 100%; }
        .file { display: inline-flex; align-items: center; gap: 6px; margin: 3px 0; padding: 6px 10px; border-radius: 10px; background: color-mix(in srgb, var(--accent) 10%, transparent); color: var(--accent); font-size: 13px; text-decoration: none; }
        .file.missing { color: var(--muted); }
        </style>
        </head>
        <body>
        <header><h1>\(escape(chatTitle))</h1><p>\(escape(period(messages))) · сообщений: \(messages.count)</p></header>
        <main>
        \(body)</main>
        </body>
        </html>

        """
    }

    private static func mediaHTML(_ item: MediaDTO, path: String?) -> String {
        let label = escape(mediaLabel(item))
        guard let path else { return "<span class=\"file missing\">📎 \(label)</span>" }
        let source = escape(path.split(separator: "/").map { String($0).addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? String($0) }.joined(separator: "/"))
        let kind = item.kind.lowercased()
        let mime = (item.mimeType ?? "").lowercased()
        if kind.contains("photo") || kind.contains("sticker") || mime.hasPrefix("image/") {
            return "<a href=\"\(source)\" target=\"_blank\"><img class=\"media\" src=\"\(source)\" alt=\"\(label)\" loading=\"lazy\"></a>"
        }
        if kind.contains("video") || mime.hasPrefix("video/") {
            return "<video class=\"media\" src=\"\(source)\" controls preload=\"metadata\"></video>"
        }
        if kind.contains("voice") || kind.contains("audio") || mime.hasPrefix("audio/") {
            return "<audio class=\"media\" src=\"\(source)\" controls preload=\"none\"></audio>"
        }
        return "<a class=\"file\" href=\"\(source)\" download>📎 \(label)</a>"
    }
}
