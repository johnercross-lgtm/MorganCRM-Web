import XCTest
@testable import MorganCRMWebCore

final class AgentWorkspaceTests: XCTestCase {
    private var base: URL!
    private var root: URL!
    private var quarantine: URL!
    private var workspace: AgentWorkspace!

    override func setUpWithError() throws {
        base = FileManager.default.temporaryDirectory.appendingPathComponent("agents-\(UUID().uuidString)")
        root = base.appendingPathComponent("Agents")
        quarantine = base.appendingPathComponent("Quarantine")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        workspace = AgentWorkspace(root: root, quarantine: quarantine)
    }

    override func tearDownWithError() throws { try? FileManager.default.removeItem(at: base) }

    func testNewProjectHasTheStandardShape() throws {
        let project = try workspace.createProject(name: "Palmy")
        XCTAssertEqual(Set(project.sections), Set(AgentWorkspace.standardSections))
        XCTAssertEqual(project.kind, "project")
        let names = try workspace.list(path: "Palmy").map(\.name)
        for section in AgentWorkspace.standardSections { XCTAssertTrue(names.contains(section)) }
        XCTAssertTrue(names.contains("project.json"))
        XCTAssertTrue(try workspace.read(path: "Palmy/brief/BRIEF.md").text?.contains("Бриф") == true)
    }

    func testAProjectCannotBeCreatedTwiceOrWithABadName() throws {
        _ = try workspace.createProject(name: "A")
        XCTAssertThrowsError(try workspace.createProject(name: "A"))
        for bad in ["", "  ", "../x", "a/b", ".hidden"] { XCTAssertThrowsError(try workspace.createProject(name: bad), bad) }
    }

    func testPathsCannotLeaveTheRoot() throws {
        try "secret".write(to: base.appendingPathComponent("outside.txt"), atomically: true, encoding: .utf8)
        XCTAssertThrowsError(try workspace.read(path: "../outside.txt"))
        XCTAssertThrowsError(try workspace.list(path: ".."))
        XCTAssertThrowsError(try workspace.resolve("a/../../outside.txt"))
    }

    func testASymlinkOutOfTheRootIsShownButNeverFollowed() throws {
        let outside = base.appendingPathComponent("elsewhere")
        try FileManager.default.createDirectory(at: outside, withIntermediateDirectories: true)
        try "x".write(to: outside.appendingPathComponent("f.txt"), atomically: true, encoding: .utf8)
        try FileManager.default.createSymbolicLink(at: root.appendingPathComponent("link"), withDestinationURL: outside)
        let entry = try XCTUnwrap(workspace.list(path: "").first { $0.name == "link" })
        XCTAssertTrue(entry.external)
        XCTAssertThrowsError(try workspace.list(path: "link"))
        XCTAssertThrowsError(try workspace.read(path: "link/f.txt"))
    }

    func testTheRootItselfMayBeASymlink() throws {
        // Agents is a link to ~/Documents/АГЕНТЫ on the real machine.
        let real = base.appendingPathComponent("Real")
        try FileManager.default.createDirectory(at: real, withIntermediateDirectories: true)
        try "hi".write(to: real.appendingPathComponent("a.md"), atomically: true, encoding: .utf8)
        let link = base.appendingPathComponent("Link")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: real)
        let linked = AgentWorkspace(root: link, quarantine: quarantine)
        XCTAssertEqual(try linked.read(path: "a.md").text, "hi")
        XCTAssertEqual(try linked.list(path: "").map(\.name), ["a.md"])
    }

    func testWritingAndReadingText() throws {
        _ = try workspace.createProject(name: "P")
        let saved = try workspace.write(path: "P/docs/note.md", content: "Привет, мир")
        XCTAssertEqual(saved.text, "Привет, мир")
        XCTAssertTrue(saved.editable)
        XCTAssertEqual(try workspace.read(path: "P/docs/note.md").text, "Привет, мир")
        XCTAssertThrowsError(try workspace.write(path: "P/nope/note.md", content: "x"), "No silent parent folders.")
    }

    func testSecretsAreMaskedAndCannotBeWrittenOrDownloaded() throws {
        _ = try workspace.createProject(name: "P")
        let json = #"{"assistants":{"url":"https://api.x.app/v1?token=abc123","token":"mcp_ZZZZZZZZZZZZZZZZ"}}"#
        try json.write(to: root.appendingPathComponent("P/bridge/palmy-connections.json"), atomically: true, encoding: .utf8)
        let file = try workspace.read(path: "P/bridge/palmy-connections.json")
        XCTAssertTrue(file.masked)
        XCTAssertFalse(file.editable)
        let text = try XCTUnwrap(file.text)
        XCTAssertFalse(text.contains("mcp_ZZZZ"))
        XCTAssertFalse(text.contains("abc123"))
        XCTAssertTrue(text.contains("assistants"))
        XCTAssertThrowsError(try workspace.write(path: "P/bridge/palmy-connections.json", content: "{}"))
        XCTAssertThrowsError(try workspace.raw(path: "P/bridge/palmy-connections.json"))
        try "API_KEY=sk-live-123\nNAME=ok\n".write(to: root.appendingPathComponent("P/.env"), atomically: true, encoding: .utf8)
        XCTAssertFalse(try XCTUnwrap(workspace.read(path: "P/.env").text).contains("sk-live-123"))
    }

    func testDeleteMovesToQuarantineAndKeepsTheContent() throws {
        _ = try workspace.createProject(name: "P")
        _ = try workspace.write(path: "P/docs/old.md", content: "keep me")
        let moved = try workspace.trash(path: "P/docs/old.md")
        XCTAssertFalse(FileManager.default.fileExists(atPath: root.appendingPathComponent("P/docs/old.md").path))
        XCTAssertEqual(try String(contentsOfFile: moved, encoding: .utf8), "keep me")
        XCTAssertTrue(moved.hasPrefix(quarantine.path))
    }

    func testServiceFoldersCannotBeMovedOrTrashed() throws {
        try FileManager.default.createDirectory(at: root.appendingPathComponent("MyChatBot"), withIntermediateDirectories: true)
        XCTAssertThrowsError(try workspace.trash(path: "MyChatBot"))
        XCTAssertThrowsError(try workspace.move(from: "MyChatBot", to: "Other"))
        XCTAssertThrowsError(try workspace.trash(path: ""))
        // Inside a service folder ordinary work is still allowed.
        _ = try workspace.write(path: "MyChatBot/notes.md", content: "ok")
        XCTAssertEqual(try workspace.overview().projects.first { $0.name == "MyChatBot" }?.kind, "system")
    }

    func testMoveRefusesToOverwriteAndToNestAFolderInsideItself() throws {
        _ = try workspace.createProject(name: "A")
        _ = try workspace.write(path: "A/docs/one.md", content: "1")
        _ = try workspace.write(path: "A/docs/two.md", content: "2")
        XCTAssertThrowsError(try workspace.move(from: "A/docs/one.md", to: "A/docs/two.md"))
        XCTAssertThrowsError(try workspace.move(from: "A/docs", to: "A/docs/inner"))
        try workspace.move(from: "A/docs/one.md", to: "A/brief/one.md")
        XCTAssertEqual(try workspace.read(path: "A/brief/one.md").text, "1")
    }

    func testBackupDotfilesCanBeMovedToTheArchive() throws {
        _ = try workspace.createProject(name: "A")
        try "x".write(to: root.appendingPathComponent("A/.mcp.json.bak-1"), atomically: true, encoding: .utf8)
        try workspace.move(from: "A/.mcp.json.bak-1", to: "A/archive/.mcp.json.bak-1")
        XCTAssertTrue(FileManager.default.fileExists(atPath: root.appendingPathComponent("A/archive/.mcp.json.bak-1").path))
        // A brand-new hidden file is still refused.
        XCTAssertThrowsError(try workspace.createFile(path: "A/.secret"))
    }

    func testUploadsKeepEveryFileByNumberingDuplicates() throws {
        _ = try workspace.createProject(name: "A")
        let first = try workspace.upload(directory: "A/docs", fileName: "price.pdf", data: Data([1, 2, 3]))
        let second = try workspace.upload(directory: "A/docs", fileName: "price.pdf", data: Data([4]))
        XCTAssertEqual(first.name, "price.pdf")
        XCTAssertEqual(second.name, "price (2).pdf")
        XCTAssertEqual(try workspace.read(path: "A/docs/price.pdf").kind, "pdf")
        XCTAssertThrowsError(try workspace.upload(directory: "A/docs", fileName: "../evil.txt", data: Data()))
    }

    func testBridgeShowsServersAndConnectionNamesButNoTokens() throws {
        _ = try workspace.createProject(name: "Palmy")
        let connections = base.appendingPathComponent("palmy-connections.json")
        try #"{"assistants":{"token":"mcp_SECRETSECRETSECRET"},"knowledge":{"token":"mcp_OTHEROTHEROTHER"}}"#
            .write(to: connections, atomically: true, encoding: .utf8)
        let config = #"{"mcpServers":{"palmy-bridge":{"command":"node","args":["/x/index.mjs"],"env":{"MYCHATBOT_CONNECTIONS_FILE":"\#(connections.path)","API_TOKEN":"abcd"}}}}"#
        try config.write(to: root.appendingPathComponent("Palmy/.mcp.json"), atomically: true, encoding: .utf8)
        let bridge = try workspace.bridge(project: "Palmy")
        let server = try XCTUnwrap(bridge.servers.first)
        XCTAssertEqual(server.name, "palmy-bridge")
        XCTAssertTrue(server.connectionsExist)
        XCTAssertEqual(server.connectionNames, ["assistants", "knowledge"])
        XCTAssertEqual(server.env.first { $0.key == "API_TOKEN" }?.value, "••••••")
        let overview = try workspace.overview()
        XCTAssertEqual(overview.projects.first { $0.name == "Palmy" }?.bridgeServers, ["palmy-bridge"])
        XCTAssertEqual(overview.projects.first { $0.name == "Palmy" }?.hasBridge, true)
    }

    func testSearchFindsByNameIgnoringCaseAndSkipsNoise() throws {
        _ = try workspace.createProject(name: "Мирумклиник")
        _ = try workspace.write(path: "Мирумклиник/docs/Прайс.md", content: "x")
        try FileManager.default.createDirectory(at: root.appendingPathComponent("node_modules/pkg"), withIntermediateDirectories: true)
        try "x".write(to: root.appendingPathComponent("node_modules/pkg/прайс.txt"), atomically: true, encoding: .utf8)
        let hits = workspace.search(query: "ПРАЙС").map(\.name)
        XCTAssertEqual(hits, ["Прайс.md"])
        XCTAssertTrue(workspace.search(query: "а").isEmpty, "One letter is not a search.")
    }

    func testOverviewSeparatesProjectsFromLooseFiles() throws {
        _ = try workspace.createProject(name: "P")
        try "x".write(to: root.appendingPathComponent("brief.rtf"), atomically: true, encoding: .utf8)
        let overview = try workspace.overview()
        XCTAssertEqual(overview.projects.map(\.name), ["P"])
        XCTAssertEqual(overview.looseFiles.map(\.name), ["brief.rtf"])
    }
}
