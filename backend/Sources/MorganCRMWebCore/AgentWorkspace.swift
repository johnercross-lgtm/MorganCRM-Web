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

    static let standardSections = ["bridge", "docs", "brief", "knowledge", "artifacts", "archive"]
    /// Folders other tools address by absolute path (MCP bridges, scripts):
    /// they can be edited but never renamed, moved or trashed from here.
    static let protectedTopLevel: Set<String> = [
        "MyChatBot", "node_modules", "scripts", "outputs", "sales-platform-mcp-wrapper",
        "ttm-hr-mcp-wrapper", "ttm-hr-backups", "ttm-hr-webhook", "ttm-hr-candidate-search", "ttm-hr-sales-platform-migration",
    ]
    static let hiddenNames: Set<String> = [".DS_Store", ".git", "node_modules", ".Trash"]
    static let maxTextBytes = 1_000_000

    let root: URL
    let quarantine: URL
    private let rootReal: String

    init(root: URL, quarantine: URL) {
        self.root = root
        self.quarantine = quarantine
        self.rootReal = Self.realPath(root)
    }

    public static func standard() -> AgentWorkspace {
        let home = FileManager.default.homeDirectoryForCurrentUser
        let configured = ProcessInfo.processInfo.environment["MORGANCRM_AGENTS_ROOT"]
        let root = configured.map { URL(fileURLWithPath: $0) }
            ?? home.appendingPathComponent("AI_Workspace/Agents", isDirectory: true)
        let quarantine = ProcessInfo.processInfo.environment["MORGANCRM_AGENTS_QUARANTINE"].map { URL(fileURLWithPath: $0) }
            ?? home.appendingPathComponent("AI_Workspace/Quarantine", isDirectory: true)
        return AgentWorkspace(root: root, quarantine: quarantine)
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

struct AgentWriteInput: Decodable, Sendable { let path: String; let content: String }
struct AgentPathInput: Decodable, Sendable { let path: String }
struct AgentMoveInput: Decodable, Sendable { let from: String; let to: String }
struct AgentProjectInput: Decodable, Sendable { let name: String }
struct AgentUploadInput: Decodable, Sendable { let path: String; let fileName: String; let dataBase64: String }
struct AgentTrashDTO: Codable, Sendable { let quarantinePath: String }
