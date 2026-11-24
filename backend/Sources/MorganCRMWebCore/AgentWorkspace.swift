import Foundation
import UniformTypeIdentifiers

/// The "Agents" folder as a project shell: client projects, their MCP bridge,
/// documents, brief, knowledge base and artifacts, all in one tree.
///
/// Every path that comes in is relative to the root and is checked against the
/// *real* location of the root, so `..` and symlinks cannot lead out of it.
/// Nothing is ever deleted: "delete" moves the item into Quarantine.
public struct AgentWorkspace: Sendable {
    struct Failure: LocalizedError {
        let message: String
        var errorDescription: String? { message }
        init(_ message: String) { self.message = message }
    }

    struct Cancelled: Error {}

    static let standardSections = ["bridge", "docs", "brief", "knowledge", "artifacts", "archive"]
    /// Folders other tools address by absolute path (MCP bridges, scripts):
    /// they can be edited but never renamed, moved or trashed from here.
    static let protectedTopLevel: Set<String> = [
        "MyChatBot", "node_modules", "scripts", "outputs", "sales-platform-mcp-wrapper",
        "ttm-hr-mcp-wrapper", "ttm-hr-backups", "ttm-hr-webhook", "ttm-hr-candidate-search", "ttm-hr-sales-platform-migration",
    ]
    static let hiddenNames: Set<String> = [".DS_Store", ".git", "node_modules", ".Trash"]
    static let maxTextBytes = 1_000_000

    /// Files outside the Agents folder that may name a project by its path.
    struct ExternalConfig: Sendable { let url: URL; let isCodexTOML: Bool }

    let root: URL
    let quarantine: URL
    let externalConfigs: [ExternalConfig]
    private let rootReal: String

    init(root: URL, quarantine: URL, externalConfigs: [ExternalConfig] = []) {
        self.root = root
        self.quarantine = quarantine
        self.externalConfigs = externalConfigs
        self.rootReal = Self.realPath(root)
    }

    public static func standard() -> AgentWorkspace {
        let home = FileManager.default.homeDirectoryForCurrentUser
        let configured = ProcessInfo.processInfo.environment["MORGANCRM_AGENTS_ROOT"]
        let root = configured.map { URL(fileURLWithPath: $0) }
            ?? home.appendingPathComponent("AI_Workspace/Agents", isDirectory: true)
        let quarantine = ProcessInfo.processInfo.environment["MORGANCRM_AGENTS_QUARANTINE"].map { URL(fileURLWithPath: $0) }
            ?? home.appendingPathComponent("AI_Workspace/Quarantine", isDirectory: true)
        let configs = [
            ExternalConfig(url: home.appendingPathComponent(".codex/config.toml"), isCodexTOML: true),
            ExternalConfig(url: home.appendingPathComponent(".claude.json"), isCodexTOML: false),
        ]
        return AgentWorkspace(root: root, quarantine: quarantine, externalConfigs: configs)
    }

    // MARK: - Paths

    static func realPath(_ url: URL) -> String {
        var existing = url
        var tail: [String] = []
        while !FileManager.default.fileExists(atPath: existing.path), existing.pathComponents.count > 1 {
            tail.insert(existing.lastPathComponent, at: 0)
            existing.deleteLastPathComponent()
        }
        var buffer = [CChar](repeating: 0, count: Int(PATH_MAX))
        let resolved = realpath(existing.path, &buffer) != nil ? String(cString: buffer) : existing.path
        return tail.reduce(resolved) { $0 + "/" + $1 }
    }

    private func contained(_ real: String) -> Bool { real == rootReal || real.hasPrefix(rootReal + "/") }

    func resolve(_ relative: String) throws -> URL {
        let parts = relative.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
        for part in parts where part == ".." || part == "." || part.contains("\0") {
            throw Failure("Недопустимый путь.")
        }
        let url = parts.reduce(root) { $0.appendingPathComponent($1) }
        guard contained(Self.realPath(url)) else { throw Failure("Путь за пределами папки агентов.") }
        return url
    }

    func relativePath(_ url: URL) -> String {
        let real = Self.realPath(url)
        if real == rootReal { return "" }
        if real.hasPrefix(rootReal + "/") { return String(real.dropFirst(rootReal.count + 1)) }
        let lexical = url.path
        let base = root.path
        return lexical.hasPrefix(base + "/") ? String(lexical.dropFirst(base.count + 1)) : lexical
    }

    private func requireTopLevelUnprotected(_ relative: String) throws {
        let parts = relative.split(separator: "/", omittingEmptySubsequences: true)
        guard let first = parts.first else { throw Failure("Нельзя менять корневую папку.") }
        if parts.count == 1, Self.protectedTopLevel.contains(String(first)) {
            throw Failure("«\(first)» — служебная папка: на неё ссылаются MCP-мосты, переименовывать и убирать её нельзя.")
        }
    }

    // MARK: - Kinds, secrets

    static func kind(of url: URL, isDirectory: Bool) -> String {
        if isDirectory { return "folder" }
        switch url.pathExtension.lowercased() {
        case "md", "markdown", "txt", "json", "csv", "tsv", "yaml", "yml", "toml", "js", "mjs", "cjs", "ts", "tsx", "jsx",
             "swift", "py", "sh", "zsh", "html", "css", "xml", "log", "ini", "conf", "env", "sql", "mcp": return "text"
        case "png", "jpg", "jpeg", "gif", "webp", "heic", "svg", "bmp": return "image"
        case "pdf": return "pdf"
        case "mp3", "m4a", "wav", "aac", "ogg", "flac": return "audio"
        case "mp4", "mov", "m4v", "webm": return "video"
        case "": return url.lastPathComponent.hasPrefix(".") ? "text" : "binary"
        default: return "binary"
        }
    }

    static func isSecretFile(_ name: String) -> Bool {
        let lower = name.lowercased()
        return lower.contains("connections") || lower.hasPrefix(".env") || lower.hasSuffix(".env")
            || lower.contains("secret") || lower.contains("credential") || lower.contains("token")
            || lower.hasSuffix(".pem") || lower.hasSuffix(".key") || lower.hasSuffix(".p12")
    }

    private static let sensitiveKey = "(?:token|secret|password|passwd|api[_-]?key|authorization|bearer|cookie|private[_-]?key|access[_-]?key)"

    /// Values of secret-looking keys and URL query strings are hidden, so a
    /// token never reaches the browser; the structure stays readable.
    static func masked(_ text: String) -> String {
        var result = text
        let rules: [(String, String)] = [
            ("(\"[^\"\\n]*\(sensitiveKey)[^\"\\n]*\"\\s*:\\s*)\"[^\"\\n]*\"", "$1\"••••••\""),
            ("(?im)^(\\s*[A-Za-z0-9_.-]*\(sensitiveKey)[A-Za-z0-9_.-]*\\s*[=:]\\s*).+$", "$1••••••"),
            ("(https?://[^\\s\"'?]+)\\?[^\\s\"']+", "$1?••••••"),
            ("(Bearer\\s+)[A-Za-z0-9._~+/=-]{8,}", "$1••••••"),
            ("\\bmcp_[A-Za-z0-9_-]{10,}", "mcp_••••••"),
        ]
        for (pattern, template) in rules {
            guard let expression = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { continue }
            result = expression.stringByReplacingMatches(in: result, range: NSRange(result.startIndex..., in: result), withTemplate: template)
        }
        if text.hasPrefix("{") == false, let dotenv = try? NSRegularExpression(pattern: "(?m)^([A-Z][A-Z0-9_]*=)(.+)$", options: []) {
            result = dotenv.stringByReplacingMatches(in: result, range: NSRange(result.startIndex..., in: result), withTemplate: "$1••••••")
        }
        return result
    }

    static func mimeType(for url: URL) -> String {
        UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
    }

    // MARK: - Listing

    private func entry(_ url: URL, parentRelative: String) -> AgentEntryDTO {
        let keys: Set<URLResourceKey> = [.isDirectoryKey, .isSymbolicLinkKey, .fileSizeKey, .contentModificationDateKey]
        let values = try? url.resourceValues(forKeys: keys)
        let isLink = values?.isSymbolicLink ?? false
        let real = Self.realPath(url)
        let isDirectory = (try? URL(fileURLWithPath: real).resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? values?.isDirectory ?? false
        let name = url.lastPathComponent
        let relative = parentRelative.isEmpty ? name : parentRelative + "/" + name
        let children = isDirectory && contained(real)
            ? (try? FileManager.default.contentsOfDirectory(atPath: real).filter { !Self.hiddenNames.contains($0) }.count)
            : nil
        return AgentEntryDTO(
            name: name, path: relative, isDirectory: isDirectory, isSymlink: isLink, external: !contained(real),
            size: isDirectory ? nil : values?.fileSize.map(Int64.init), modifiedAt: values?.contentModificationDate,
            kind: Self.kind(of: url, isDirectory: isDirectory), childCount: children
        )
    }

    public func list(path: String) throws -> [AgentEntryDTO] {
        let directory = try resolve(path)
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: directory.path, isDirectory: &isDirectory), isDirectory.boolValue else {
            throw Failure("Это не папка.")
        }
        let names = try FileManager.default.contentsOfDirectory(atPath: directory.path)
            .filter { !Self.hiddenNames.contains($0) }
        let parent = relativePath(directory)
        return names.map { entry(directory.appendingPathComponent($0), parentRelative: parent) }
            .sorted { lhs, rhs in
                if lhs.isDirectory != rhs.isDirectory { return lhs.isDirectory }
                return lhs.name.localizedStandardCompare(rhs.name) == .orderedAscending
            }
    }

    public func overview() throws -> AgentOverviewDTO {
        let entries = try list(path: "")
        let projects = entries.filter { $0.isDirectory && !$0.external && !$0.name.hasPrefix(".") }.map { entry -> AgentProjectDTO in
            let url = root.appendingPathComponent(entry.name)
            let system = Self.protectedTopLevel.contains(entry.name)
            let sections = Self.standardSections.filter { FileManager.default.fileExists(atPath: url.appendingPathComponent($0).path) }
            let servers = (try? bridgeServers(in: url)) ?? []
            return AgentProjectDTO(
                name: entry.name, path: entry.path, kind: system ? "system" : "project", modifiedAt: entry.modifiedAt,
                childCount: entry.childCount ?? 0, hasBridge: !servers.isEmpty,
                bridgeServers: servers.map(\.name), sections: sections
            )
        }
        let files = entries.filter { !$0.isDirectory }
        return AgentOverviewDTO(rootPath: rootReal, projects: projects, looseFiles: files)
    }

    // MARK: - Reading

    public func read(path: String) throws -> AgentFileDTO {
        let url = try resolve(path)
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory), !isDirectory.boolValue else {
            throw Failure("Файл не найден.")
        }
        let values = try url.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
        let kind = Self.kind(of: url, isDirectory: false)
        let secret = Self.isSecretFile(url.lastPathComponent)
        var text: String?
        var truncated = false
        var finalKind = kind
        if kind == "text" {
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            let data = try handle.read(upToCount: Self.maxTextBytes + 1) ?? Data()
            truncated = data.count > Self.maxTextBytes
            if let decoded = String(data: truncated ? data.prefix(Self.maxTextBytes) : data, encoding: .utf8) {
                text = secret ? Self.masked(decoded) : decoded
            } else {
                finalKind = "binary"
            }
        }
        return AgentFileDTO(
            path: relativePath(url), name: url.lastPathComponent, kind: finalKind, mimeType: Self.mimeType(for: url),
            size: Int64(values.fileSize ?? 0), modifiedAt: values.contentModificationDate, text: text,
            masked: secret && text != nil, truncated: truncated, editable: finalKind == "text" && !secret && !truncated
        )
    }

    /// The file itself, for images, PDFs and downloads. Secret files stay closed.
    public func raw(path: String) throws -> (url: URL, mimeType: String) {
        let url = try resolve(path)
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory), !isDirectory.boolValue else {
            throw Failure("Файл не найден.")
        }
        if Self.isSecretFile(url.lastPathComponent) { throw Failure("Секретные файлы открываются только в Finder.") }
        return (url, Self.mimeType(for: url))
    }

    // MARK: - Changing things

    public func write(path: String, content: String) throws -> AgentFileDTO {
        let url = try resolve(path)
        guard !Self.isSecretFile(url.lastPathComponent) else { throw Failure("Секретный файл: правьте его вручную, чтобы токены не попали в браузер.") }
        var isDirectory: ObjCBool = false
        if FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory), isDirectory.boolValue {
            throw Failure("Это папка.")
        }
        guard FileManager.default.fileExists(atPath: url.deletingLastPathComponent().path) else { throw Failure("Папки назначения нет.") }
        try content.write(to: url, atomically: true, encoding: .utf8)
        return try read(path: path)
    }

    /// New things may not start with a dot; moving an existing dotfile (a `.mcp.json.bak`) may keep it.
    private func cleanName(_ raw: String, allowHidden: Bool = false) throws -> String {
        let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name.count <= 120, !name.contains("/"), !name.contains("\0"), name != ".", name != "..",
              allowHidden || !name.hasPrefix(".") else {
            throw Failure("Недопустимое имя.")
        }
        return name
    }

    public func makeFolder(path: String) throws {
        let url = try resolve(path)
        guard !FileManager.default.fileExists(atPath: url.path) else { throw Failure("Такая папка уже есть.") }
        _ = try cleanName(url.lastPathComponent)
        guard FileManager.default.fileExists(atPath: url.deletingLastPathComponent().path) else { throw Failure("Родительской папки нет.") }
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: false)
    }

    public func createFile(path: String) throws -> AgentFileDTO {
        let url = try resolve(path)
        guard !FileManager.default.fileExists(atPath: url.path) else { throw Failure("Такой файл уже есть.") }
        _ = try cleanName(url.lastPathComponent)
        return try write(path: path, content: "")
    }

    /// A project with the standard shape: bridge, docs, brief, knowledge, artifacts, archive.
    public func createProject(name: String) throws -> AgentProjectDTO {
        let clean = try cleanName(name)
        let url = root.appendingPathComponent(clean, isDirectory: true)
        guard !FileManager.default.fileExists(atPath: url.path) else { throw Failure("Проект «\(clean)» уже есть.") }
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: false)
        for section in Self.standardSections {
            try FileManager.default.createDirectory(at: url.appendingPathComponent(section, isDirectory: true), withIntermediateDirectories: false)
        }
        let meta: [String: Any] = ["name": clean, "createdAt": ISO8601DateFormatter().string(from: Date()), "layout": 1]
        try JSONSerialization.data(withJSONObject: meta, options: [.prettyPrinted, .sortedKeys]).write(to: url.appendingPathComponent("project.json"))
        let brief = "# \(clean)\n\n## Бриф\n\n- Клиент:\n- Цель:\n- Каналы:\n- Что должен делать агент:\n"
        try brief.write(to: url.appendingPathComponent("brief/BRIEF.md"), atomically: true, encoding: .utf8)
        return try overview().projects.first { $0.name == clean }
            ?? AgentProjectDTO(name: clean, path: clean, kind: "project", modifiedAt: Date(), childCount: Self.standardSections.count + 1,
                               hasBridge: false, bridgeServers: [], sections: Self.standardSections)
    }

    public func move(from: String, to: String) throws {
        let source = try resolve(from)
        let destination = try resolve(to)
        try requireTopLevelUnprotected(from)
        guard FileManager.default.fileExists(atPath: source.path) else { throw Failure("Исходного файла нет.") }
        guard !FileManager.default.fileExists(atPath: destination.path) else { throw Failure("Назначение уже занято.") }
        guard FileManager.default.fileExists(atPath: destination.deletingLastPathComponent().path) else { throw Failure("Папки назначения нет.") }
        _ = try cleanName(destination.lastPathComponent, allowHidden: true)
        if relativePath(destination).hasPrefix(relativePath(source) + "/") { throw Failure("Нельзя переместить папку внутрь себя.") }
        try FileManager.default.moveItem(at: source, to: destination)
    }

    /// "Delete" never deletes: the item goes to Quarantine, as the workspace rules say.
    public func trash(path: String) throws -> String {
        let url = try resolve(path)
        try requireTopLevelUnprotected(path)
        guard FileManager.default.fileExists(atPath: url.path) else { throw Failure("Не найдено.") }
        try FileManager.default.createDirectory(at: quarantine, withIntermediateDirectories: true)
        let stamp = DateFormatter()
        stamp.dateFormat = "yyyy-MM-dd_HHmmss"
        var destination = quarantine.appendingPathComponent("\(stamp.string(from: Date()))_\(url.lastPathComponent)")
        var attempt = 2
        while FileManager.default.fileExists(atPath: destination.path) {
            destination = quarantine.appendingPathComponent("\(stamp.string(from: Date()))_\(attempt)_\(url.lastPathComponent)")
            attempt += 1
        }
        try FileManager.default.moveItem(at: url, to: destination)
        return destination.path
    }

    public func upload(directory: String, fileName: String, data: Data) throws -> AgentEntryDTO {
        let folder = try resolve(directory)
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: folder.path, isDirectory: &isDirectory), isDirectory.boolValue else { throw Failure("Это не папка.") }
        let clean = try cleanName(fileName)
        let base = (clean as NSString).deletingPathExtension
        let ext = (clean as NSString).pathExtension
        var target = folder.appendingPathComponent(clean)
        var counter = 2
        while FileManager.default.fileExists(atPath: target.path) {
            target = folder.appendingPathComponent(ext.isEmpty ? "\(base) (\(counter))" : "\(base) (\(counter)).\(ext)")
            counter += 1
        }
        try data.write(to: target, options: .atomic)
        return entry(target, parentRelative: relativePath(folder))
    }

    public func reveal(path: String) throws {
        let url = try resolve(path)
        guard FileManager.default.fileExists(atPath: url.path) else { throw Failure("Не найдено.") }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        process.arguments = ["-R", url.path]
        try process.run()
    }


    // MARK: - Renaming a project after a chat

    /// A chat title as a folder name: no path separators, one line, no leading dot.
    static func folderName(fromTitle title: String) -> String {
        var name = title.unicodeScalars.map { scalar -> String in
            if scalar == "/" || scalar == ":" || scalar == "\\" { return "-" }
            if CharacterSet.controlCharacters.contains(scalar) || scalar == "\0" { return " " }
            return String(scalar)
        }.joined()
        name = name.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        while name.hasPrefix(".") { name.removeFirst() }
        name = name.trimmingCharacters(in: .whitespaces)
        return String(name.prefix(120)).trimmingCharacters(in: .whitespaces)
    }

    /// Who names this project folder by path. `blocking` would break (a bridge or
    /// server pointing into it); `warnings` are harmless to run but get orphaned
    /// (Codex trust, Claude history); `notes` are documentation that goes stale.
    public func references(project: String) throws -> AgentReferencesDTO {
        let name = project.split(separator: "/").first.map(String.init) ?? ""
        guard !name.isEmpty, name == project else { throw Failure("Нужна папка проекта верхнего уровня.") }
        _ = try resolve(name)
        let normalized = name.precomposedStringWithCanonicalMapping
        guard let expression = try? NSRegularExpression(pattern: "(?:АГЕНТЫ|Agents)/\\Q\(normalized)\\E(?![\\p{L}\\p{N}_.-])", options: []) else {
            return AgentReferencesDTO(blocking: [], warnings: [], notes: [])
        }
        func scan(_ url: URL, label: String, classify: (String) -> String) -> [(String, AgentReferenceDTO)] {
            guard let data = FileManager.default.contents(atPath: url.path),
                  let text = String(data: data, encoding: .utf8)?.precomposedStringWithCanonicalMapping else { return [] }
            var found: [(String, AgentReferenceDTO)] = []
            for (index, line) in text.split(separator: "\n", omittingEmptySubsequences: false).enumerated() {
                let value = String(line)
                guard expression.firstMatch(in: value, range: NSRange(value.startIndex..., in: value)) != nil else { continue }
                let excerpt = String(value.trimmingCharacters(in: .whitespaces).prefix(140))
                found.append((classify(value), AgentReferenceDTO(file: label, line: index + 1, text: excerpt)))
            }
            return found
        }
        var blocking: [AgentReferenceDTO] = []
        var warnings: [AgentReferenceDTO] = []
        var notes: [AgentReferenceDTO] = []
        func file(_ hit: (String, AgentReferenceDTO)) {
            switch hit.0 {
            case "blocking": blocking.append(hit.1)
            case "warning": warnings.append(hit.1)
            default: notes.append(hit.1)
            }
        }
        for config in externalConfigs {
            let label = config.url.path.replacingOccurrences(of: FileManager.default.homeDirectoryForCurrentUser.path, with: "~")
            scan(config.url, label: label) { line in
                if config.isCodexTOML { return line.trimmingCharacters(in: .whitespaces).hasPrefix("[projects.") ? "warning" : "blocking" }
                return "warning"
            }.forEach(file)
        }
        // Bridges of other projects, and the documentation that lists workspaces.
        let top = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
        for entryName in top where !Self.hiddenNames.contains(entryName) {
            let mcp = root.appendingPathComponent(entryName).appendingPathComponent(".mcp.json")
            scan(mcp, label: "\(entryName)/.mcp.json") { _ in "blocking" }.forEach(file)
        }
        let registry = root.appendingPathComponent("MyChatBot/registry")
        for doc in (try? FileManager.default.contentsOfDirectory(atPath: registry.path)) ?? [] where doc.hasSuffix(".md") {
            scan(registry.appendingPathComponent(doc), label: "MyChatBot/registry/\(doc)") { _ in "note" }.forEach(file)
        }
        return AgentReferencesDTO(blocking: blocking, warnings: warnings, notes: notes)
    }

    /// Renames a top-level project folder to a chat's name. Refuses when something
    /// would break; the caller learns what, and nothing is touched.
    public func renameProject(from: String, toTitle: String) throws -> AgentRenameDTO {
        let source = try resolve(from)
        try requireTopLevelUnprotected(from)
        guard from.split(separator: "/").count == 1 else { throw Failure("Переименовывать можно только папку проекта.") }
        guard FileManager.default.fileExists(atPath: source.path) else { throw Failure("Проекта нет.") }
        let name = Self.folderName(fromTitle: toTitle)
        guard !name.isEmpty else { throw Failure("Из названия чата не получилось собрать имя папки.") }
        guard name != from else { throw Failure("Папка уже так называется.") }
        let destination = root.appendingPathComponent(name, isDirectory: true)
        // A case-only change is the same folder on a case-insensitive disk.
        if FileManager.default.fileExists(atPath: destination.path), name.lowercased() != from.lowercased() {
            throw Failure("Папка «\(name)» уже есть.")
        }
        let refs = try references(project: from)
        if let first = refs.blocking.first {
            throw Failure("На «\(from)» ссылаются (\(refs.blocking.count)): \(first.file), строка \(first.line ?? 0). Переименование сломало бы это подключение.")
        }
        _ = try cleanName(name)
        try FileManager.default.moveItem(at: source, to: destination)
        return AgentRenameDTO(name: name, warnings: refs.warnings, notes: refs.notes)
    }


    // MARK: - Merging two projects

    private enum MergeAction {
        case move(URL, URL)
        case rename(URL, URL)
        case duplicate(URL)
    }

    private struct MergePlan {
        var actions: [MergeAction] = []
        /// Files each action carries, so progress moves with the work, not the action count.
        var weights: [Int] = []
        var files = 0
        var bytes: Int64 = 0
        var duplicates = 0
        var renamed = 0
        var destinationPath = ""
    }

    private func isDirectoryNoFollow(_ url: URL) -> Bool {
        guard let values = try? url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey]) else { return false }
        return values.isSymbolicLink != true && values.isDirectory == true
    }

    private func treeStats(_ url: URL) -> (files: Int, bytes: Int64) {
        guard isDirectoryNoFollow(url) else {
            let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize).map(Int64.init) ?? 0
            return (1, size)
        }
        var files = 0
        var bytes: Int64 = 0
        let walker = FileManager.default.enumerator(at: url, includingPropertiesForKeys: [.fileSizeKey, .isDirectoryKey, .isSymbolicLinkKey])
        for case let item as URL in walker ?? FileManager.default.enumerator(atPath: "/")! {
            let values = try? item.resourceValues(forKeys: [.fileSizeKey, .isDirectoryKey, .isSymbolicLinkKey])
            if values?.isDirectory == true, values?.isSymbolicLink != true { continue }
            files += 1
            bytes += Int64(values?.fileSize ?? 0)
        }
        return (files, bytes)
    }

    private func mergeSuffix(_ name: String, tag: String, taken: (String) -> Bool) -> String {
        let base = (name as NSString).deletingPathExtension
        let ext = (name as NSString).pathExtension
        var attempt = 1
        while true {
            let marker = attempt == 1 ? "(из \(tag))" : "(из \(tag) \(attempt))"
            let candidate = ext.isEmpty ? "\(name) \(marker)" : "\(base) \(marker).\(ext)"
            if !taken(candidate) { return candidate }
            attempt += 1
        }
    }

    private func planMerge(from: String, to: String, mode: String, scanned: ((Int) -> Void)? = nil) throws -> (plan: MergePlan, source: URL, target: URL) {
        guard from.split(separator: "/").count == 1, to.split(separator: "/").count == 1 else { throw Failure("Объединять можно только папки проектов.") }
        guard from != to else { throw Failure("Нужны две разные папки.") }
        let source = try resolve(from)
        let target = try resolve(to)
        try requireTopLevelUnprotected(from)
        try requireTopLevelUnprotected(to)
        guard isDirectoryNoFollow(source), isDirectoryNoFollow(target) else { throw Failure("Обе папки должны существовать.") }
        guard mode == "merge" || mode == "archive" else { throw Failure("Неизвестный способ объединения.") }
        let tag = String(from.trimmingCharacters(in: .whitespaces).prefix(24))
        var plan = MergePlan()

        if mode == "archive" {
            let archive = target.appendingPathComponent("archive", isDirectory: true)
            var destination = archive.appendingPathComponent(from.trimmingCharacters(in: .whitespaces))
            var counter = 2
            while FileManager.default.fileExists(atPath: destination.path) {
                destination = archive.appendingPathComponent("\(from.trimmingCharacters(in: .whitespaces)) \(counter)")
                counter += 1
            }
            let stats = treeStats(source)
            plan.actions = [.move(source, destination)]
            plan.weights = [max(1, stats.files)]
            plan.files = stats.files
            plan.bytes = stats.bytes
            plan.destinationPath = relativePath(destination)
            return (plan, source, target)
        }

        var planned = Set<String>()
        func walk(_ src: URL, _ dst: URL) throws {
            let names = try FileManager.default.contentsOfDirectory(atPath: src.path).filter { !Self.hiddenNames.contains($0) }.sorted()
            for name in names {
                let from = src.appendingPathComponent(name)
                let destination = dst.appendingPathComponent(name)
                let sourceIsDirectory = isDirectoryNoFollow(from)
                if !FileManager.default.fileExists(atPath: destination.path) && !planned.contains(destination.path) {
                    planned.insert(destination.path)
                    let stats = treeStats(from)
                    plan.actions.append(.move(from, destination))
                    plan.weights.append(max(1, stats.files))
                    plan.files += stats.files
                    scanned?(plan.files + plan.duplicates)
                    plan.bytes += stats.bytes
                    continue
                }
                let destinationIsDirectory = isDirectoryNoFollow(destination)
                if sourceIsDirectory && destinationIsDirectory { try walk(from, destination); continue }
                if !sourceIsDirectory && !destinationIsDirectory,
                   FileManager.default.contentsEqual(atPath: from.path, andPath: destination.path) {
                    plan.actions.append(.duplicate(from))
                    plan.weights.append(0)
                    plan.duplicates += 1
                    scanned?(plan.files + plan.duplicates)
                    continue
                }
                let unique = mergeSuffix(name, tag: tag) { FileManager.default.fileExists(atPath: dst.appendingPathComponent($0).path) || planned.contains(dst.appendingPathComponent($0).path) }
                let renamedTo = dst.appendingPathComponent(unique)
                planned.insert(renamedTo.path)
                let stats = treeStats(from)
                plan.actions.append(.rename(from, renamedTo))
                plan.weights.append(max(1, stats.files))
                scanned?(plan.files + plan.duplicates)
                plan.files += stats.files
                plan.bytes += stats.bytes
                plan.renamed += stats.files
            }
        }
        try walk(source, target)
        plan.destinationPath = to
        return (plan, source, target)
    }

    /// What merging would do, without touching anything.
    public func mergePreview(from: String, to: String, mode: String) throws -> AgentMergePreviewDTO {
        let (plan, _, _) = try planMerge(from: from, to: to, mode: mode)
        return AgentMergePreviewDTO(
            mode: mode, files: plan.files, bytes: plan.bytes, duplicates: plan.duplicates, renamed: plan.renamed,
            destination: plan.destinationPath, blocking: try references(project: from).blocking
        )
    }

    /// Moves one project into another. Nothing is deleted: identical duplicates and
    /// the emptied source go to Quarantine together with a log of what moved where.
    public func merge(from: String, to: String, mode: String, handle: AgentJobCenter.Handle? = nil) throws -> AgentMergeDTO {
        handle?.update("scanning", "Проверяю, что ссылается на папку…", nil, 0, 0)
        let refs = try references(project: from)
        if let first = refs.blocking.first {
            throw Failure("На «\(from)» ссылаются (\(refs.blocking.count)): \(first.file), строка \(first.line ?? 0). Объединение убрало бы эту папку.")
        }
        handle?.update("scanning", "Считаю, что переедет…", nil, 0, 0)
        let (plan, source, _) = try planMerge(from: from, to: to, mode: mode) { found in
            handle?.update("scanning", "Считаю, что переедет: найдено файлов \(found)", nil, 0, 0)
        }
        let total = max(1, plan.weights.reduce(0, +))
        var log: [[String: String]] = []
        var done = 0
        func writePartialLog() {
            guard mode == "merge", !log.isEmpty,
                  let data = try? JSONSerialization.data(withJSONObject: ["merged": from, "into": to, "partial": true, "actions": log], options: [.prettyPrinted, .sortedKeys]) else { return }
            try? data.write(to: source.appendingPathComponent("MERGE-LOG-partial.json"))
        }
        do {
            for (index, action) in plan.actions.enumerated() {
                if handle?.isCancelled() == true { throw Cancelled() }
                switch action {
                case .move(let a, let b), .rename(let a, let b):
                    handle?.update("moving", "Переношу файлы", a.lastPathComponent, done, total)
                    if mode == "archive" { try FileManager.default.createDirectory(at: b.deletingLastPathComponent(), withIntermediateDirectories: true) }
                    try FileManager.default.moveItem(at: a, to: b)
                    log.append(["from": a.path, "to": b.path, "kind": "move"])
                case .duplicate(let a):
                    log.append(["from": a.path, "kind": "duplicate"])
                }
                done += plan.weights[index]
                handle?.update("moving", "Переношу файлы", nil, done, total)
            }
        } catch is Cancelled {
            writePartialLog()
            throw Cancelled()
        } catch {
            writePartialLog()
            throw Failure("Объединение остановилось: \(error.localizedDescription). Уже перенесено файлов: \(done). Остальное лежит на месте.")
        }
        var quarantinePath: String?
        if mode == "merge" {
            handle?.update("finishing", "Убираю пустую папку в Quarantine…", nil, total, total)
            let data = try JSONSerialization.data(withJSONObject: ["merged": from, "into": to, "actions": log], options: [.prettyPrinted, .sortedKeys])
            try data.write(to: source.appendingPathComponent("MERGE-LOG.json"))
            quarantinePath = try trash(path: from)
        }
        return AgentMergeDTO(
            target: to, files: plan.files, duplicates: plan.duplicates, renamed: plan.renamed,
            destination: plan.destinationPath, quarantinePath: quarantinePath
        )
    }

    // MARK: - Search

    public func search(query: String, limit: Int = 300) -> [AgentEntryDTO] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
        guard needle.count >= 2 else { return [] }
        var found: [AgentEntryDTO] = []
        guard let walker = FileManager.default.enumerator(
            at: URL(fileURLWithPath: rootReal), includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey], options: [.skipsPackageDescendants]
        ) else { return [] }
        for case let url as URL in walker {
            let name = url.lastPathComponent
            if Self.hiddenNames.contains(name) { walker.skipDescendants(); continue }
            let values = try? url.resourceValues(forKeys: [.isSymbolicLinkKey, .isDirectoryKey])
            if values?.isSymbolicLink == true { if values?.isDirectory == true { walker.skipDescendants() }; continue }
            guard name.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil).contains(needle) else { continue }
            let relative = relativePath(url)
            found.append(entry(url, parentRelative: (relative as NSString).deletingLastPathComponent))
            if found.count >= limit { break }
        }
        return found
    }

    // MARK: - Bridge

    struct ServerInfo { let name: String; let command: String; let args: [String]; let env: [String: String] }

    private func bridgeServers(in project: URL) throws -> [ServerInfo] {
        let file = project.appendingPathComponent(".mcp.json")
        guard FileManager.default.fileExists(atPath: file.path) else { return [] }
        let object = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any]
        let servers = object?["mcpServers"] as? [String: Any] ?? [:]
        return servers.keys.sorted().map { key in
            let server = servers[key] as? [String: Any] ?? [:]
            return ServerInfo(
                name: key, command: server["command"] as? String ?? "", args: server["args"] as? [String] ?? [],
                env: (server["env"] as? [String: Any])?.compactMapValues { $0 as? String } ?? [:]
            )
        }
    }

    public func bridge(project: String) throws -> AgentBridgeDTO {
        let url = try resolve(project)
        let servers = try bridgeServers(in: url).map { server -> AgentBridgeServerDTO in
            let env = server.env.keys.sorted().map { key -> AgentEnvDTO in
                let sensitive = Self.masked("\"\(key)\": \"\(server.env[key] ?? "")\"") != "\"\(key)\": \"\(server.env[key] ?? "")\""
                return AgentEnvDTO(key: key, value: sensitive ? "••••••" : (server.env[key] ?? ""))
            }
            let connectionsPath = server.env["MYCHATBOT_CONNECTIONS_FILE"]
            var names: [String] = []
            var exists = false
            if let connectionsPath, FileManager.default.fileExists(atPath: connectionsPath) {
                exists = true
                if let data = FileManager.default.contents(atPath: connectionsPath),
                   let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    names = object.keys.sorted()
                }
            }
            return AgentBridgeServerDTO(
                name: server.name, command: server.command, args: server.args, env: env,
                connectionsFile: connectionsPath, connectionsExist: exists, connectionNames: names
            )
        }
        let relative = relativePath(url)
        return AgentBridgeDTO(project: relative, file: FileManager.default.fileExists(atPath: url.appendingPathComponent(".mcp.json").path)
                              ? (relative.isEmpty ? ".mcp.json" : relative + "/.mcp.json") : nil, servers: servers)
    }
}

// MARK: - DTOs

public struct AgentEntryDTO: Codable, Sendable {
    let name: String
    let path: String
    let isDirectory: Bool
    let isSymlink: Bool
    /// A link that leads out of the Agents folder: shown, never followed.
    let external: Bool
    let size: Int64?
    let modifiedAt: Date?
    let kind: String
    let childCount: Int?
}

public struct AgentProjectDTO: Codable, Sendable {
    let name: String
    let path: String
    /// `project` for client work, `system` for folders other tools point at.
    let kind: String
    let modifiedAt: Date?
    let childCount: Int
    let hasBridge: Bool
    let bridgeServers: [String]
    /// Which of bridge/docs/brief/knowledge/artifacts/archive exist.
    let sections: [String]
}

public struct AgentOverviewDTO: Codable, Sendable {
    let rootPath: String
    let projects: [AgentProjectDTO]
    let looseFiles: [AgentEntryDTO]
}

public struct AgentFileDTO: Codable, Sendable {
    let path: String
    let name: String
    let kind: String
    let mimeType: String
    let size: Int64
    let modifiedAt: Date?
    let text: String?
    let masked: Bool
    let truncated: Bool
    let editable: Bool
}

public struct AgentEnvDTO: Codable, Sendable { let key: String; let value: String }

public struct AgentBridgeServerDTO: Codable, Sendable {
    let name: String
    let command: String
    let args: [String]
    let env: [AgentEnvDTO]
    let connectionsFile: String?
    let connectionsExist: Bool
    /// Which domains the connections file holds (assistants, knowledge…): names only, never tokens.
    let connectionNames: [String]
}

public struct AgentBridgeDTO: Codable, Sendable {
    let project: String
    let file: String?
    let servers: [AgentBridgeServerDTO]
}


public struct AgentReferenceDTO: Codable, Sendable {
    let file: String
    let line: Int?
    let text: String
}

public struct AgentReferencesDTO: Codable, Sendable {
    let blocking: [AgentReferenceDTO]
    let warnings: [AgentReferenceDTO]
    let notes: [AgentReferenceDTO]
}

public struct AgentRenameDTO: Codable, Sendable {
    let name: String
    let warnings: [AgentReferenceDTO]
    let notes: [AgentReferenceDTO]
}
struct AgentRenameInput: Decodable, Sendable { let from: String; let title: String }


public struct AgentMergePreviewDTO: Codable, Sendable {
    let mode: String
    let files: Int
    let bytes: Int64
    let duplicates: Int
    let renamed: Int
    let destination: String
    let blocking: [AgentReferenceDTO]
}

public struct AgentMergeDTO: Codable, Sendable {
    let target: String
    let files: Int
    let duplicates: Int
    let renamed: Int
    let destination: String
    let quarantinePath: String?
}
struct AgentMergeInput: Decodable, Sendable { let from: String; let to: String; let mode: String }

struct AgentWriteInput: Decodable, Sendable { let path: String; let content: String }
struct AgentPathInput: Decodable, Sendable { let path: String }
struct AgentMoveInput: Decodable, Sendable { let from: String; let to: String }
struct AgentProjectInput: Decodable, Sendable { let name: String }
struct AgentUploadInput: Decodable, Sendable { let path: String; let fileName: String; let dataBase64: String }
struct AgentTrashDTO: Codable, Sendable { let quarantinePath: String }
