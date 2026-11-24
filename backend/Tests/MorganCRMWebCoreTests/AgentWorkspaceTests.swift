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

    // MARK: - Renaming after a chat

    func testChatTitlesBecomeSafeFolderNames() {
        XCTAssertEqual(AgentWorkspace.folderName(fromTitle: "AI (Palmy) MyChatBot"), "AI (Palmy) MyChatBot")
        XCTAssertEqual(AgentWorkspace.folderName(fromTitle: "  AI/Продажи: тест\n  бот "), "AI-Продажи- тест бот")
        XCTAssertEqual(AgentWorkspace.folderName(fromTitle: "..скрытая"), "скрытая")
        XCTAssertEqual(AgentWorkspace.folderName(fromTitle: "Мариночка ♥️"), "Мариночка ♥️")
        XCTAssertEqual(AgentWorkspace.folderName(fromTitle: String(repeating: "я", count: 300)).count, 120)
        XCTAssertEqual(AgentWorkspace.folderName(fromTitle: "///"), "---")
    }

    func testRenameFollowsTheChatNameAndKeepsTheContent() throws {
        _ = try workspace.createProject(name: "Palmy")
        _ = try workspace.write(path: "Palmy/docs/a.md", content: "keep")
        let result = try workspace.renameProject(from: "Palmy", toTitle: "AI (Palmy) MyChatBot")
        XCTAssertEqual(result.name, "AI (Palmy) MyChatBot")
        XCTAssertFalse(FileManager.default.fileExists(atPath: root.appendingPathComponent("Palmy").path))
        XCTAssertEqual(try workspace.read(path: "AI (Palmy) MyChatBot/docs/a.md").text, "keep")
    }

    func testRenameRefusesATakenNameAndServiceFoldersAndNestedPaths() throws {
        _ = try workspace.createProject(name: "A")
        _ = try workspace.createProject(name: "B")
        XCTAssertThrowsError(try workspace.renameProject(from: "A", toTitle: "B"))
        XCTAssertThrowsError(try workspace.renameProject(from: "A", toTitle: "A"))
        XCTAssertThrowsError(try workspace.renameProject(from: "A/docs", toTitle: "X"))
        XCTAssertThrowsError(try workspace.renameProject(from: "A", toTitle: "  "))
        try FileManager.default.createDirectory(at: root.appendingPathComponent("MyChatBot"), withIntermediateDirectories: true)
        XCTAssertThrowsError(try workspace.renameProject(from: "MyChatBot", toTitle: "X"))
    }

    private func workspaceWithConfigs(codex: String, claude: String) throws -> AgentWorkspace {
        let codexURL = base.appendingPathComponent("config.toml")
        let claudeURL = base.appendingPathComponent("claude.json")
        try codex.write(to: codexURL, atomically: true, encoding: .utf8)
        try claude.write(to: claudeURL, atomically: true, encoding: .utf8)
        return AgentWorkspace(root: root, quarantine: quarantine, externalConfigs: [
            .init(url: codexURL, isCodexTOML: true), .init(url: claudeURL, isCodexTOML: false),
        ])
    }

    func testARunningServerPointingIntoTheFolderBlocksTheRename() throws {
        let guarded = try workspaceWithConfigs(
            codex: "[mcp_servers.x]\nargs = [\"/Users/u/Documents/АГЕНТЫ/Palmy/server.mjs\"]\n", claude: "{}")
        _ = try guarded.createProject(name: "Palmy")
        let refs = try guarded.references(project: "Palmy")
        XCTAssertEqual(refs.blocking.count, 1)
        XCTAssertThrowsError(try guarded.renameProject(from: "Palmy", toTitle: "Other")) { error in
            XCTAssertTrue(error.localizedDescription.contains("ссылаются"))
        }
        XCTAssertTrue(FileManager.default.fileExists(atPath: root.appendingPathComponent("Palmy").path), "Nothing was touched.")
    }

    func testTrustEntriesAndHistoryOnlyWarn() throws {
        let guarded = try workspaceWithConfigs(
            codex: "[projects.\"/Users/u/Documents/АГЕНТЫ/Palmy\"]\ntrust_level = \"trusted\"\n",
            claude: #"{"projects":{"/Users/u/AI_Workspace/Agents/Palmy":{}}}"#)
        _ = try guarded.createProject(name: "Palmy")
        let refs = try guarded.references(project: "Palmy")
        XCTAssertTrue(refs.blocking.isEmpty)
        XCTAssertEqual(refs.warnings.count, 2)
        let result = try guarded.renameProject(from: "Palmy", toTitle: "Palmy MyChatBot")
        XCTAssertEqual(result.warnings.count, 2)
    }

    func testAnotherFolderWithTheSamePrefixIsNotAReference() throws {
        let guarded = try workspaceWithConfigs(codex: "path = \"/x/АГЕНТЫ/Palmy2/a\"\n", claude: "{}")
        _ = try guarded.createProject(name: "Palmy")
        XCTAssertTrue(try guarded.references(project: "Palmy").blocking.isEmpty)
    }

    func testAnotherProjectsBridgeNamingThisFolderBlocksAndDocsOnlyNote() throws {
        _ = try workspace.createProject(name: "Palmy")
        _ = try workspace.createProject(name: "Other")
        try #"{"mcpServers":{"o":{"args":["/Users/u/Documents/АГЕНТЫ/Palmy/x.mjs"]}}}"#
            .write(to: root.appendingPathComponent("Other/.mcp.json"), atomically: true, encoding: .utf8)
        try FileManager.default.createDirectory(at: root.appendingPathComponent("MyChatBot/registry"), withIntermediateDirectories: true)
        try "| Palmy | /Users/u/Documents/АГЕНТЫ/Palmy |".write(to: root.appendingPathComponent("MyChatBot/registry/R.md"), atomically: true, encoding: .utf8)
        let refs = try workspace.references(project: "Palmy")
        XCTAssertEqual(refs.blocking.map(\.file), ["Other/.mcp.json"])
        XCTAssertEqual(refs.notes.map(\.file), ["MyChatBot/registry/R.md"])
    }

    // MARK: - Merging

    private func put(_ path: String, _ text: String) throws {
        let url = root.appendingPathComponent(path)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try text.write(to: url, atomically: true, encoding: .utf8)
    }

    private func exists(_ path: String) -> Bool { FileManager.default.fileExists(atPath: root.appendingPathComponent(path).path) }

    func testMergeMovesEverythingAndKeepsStructure() throws {
        try put("Muha stable/docs/a.md", "A")
        try put("Muha stable/docs/sub/c.md", "C")
        try put("Muha stable/x.txt", "X")
        try put("Muha/docs/b.md", "B")
        let result = try workspace.merge(from: "Muha stable", to: "Muha", mode: "merge")
        XCTAssertEqual(result.files, 3)
        XCTAssertTrue(exists("Muha/docs/a.md") && exists("Muha/docs/b.md") && exists("Muha/docs/sub/c.md") && exists("Muha/x.txt"))
        XCTAssertFalse(exists("Muha stable"), "The emptied source is gone from Agents…")
        let quarantined = try XCTUnwrap(result.quarantinePath)
        XCTAssertTrue(FileManager.default.fileExists(atPath: quarantined + "/MERGE-LOG.json"), "…and kept, with its log, in Quarantine.")
    }

    func testMergeKeepsBothWhenSameNameDiffersAndDropsIdenticalCopies() throws {
        try put("Old/notes.md", "old text")
        try put("Old/same.md", "same")
        try put("New/notes.md", "new text")
        try put("New/same.md", "same")
        let result = try workspace.merge(from: "Old", to: "New", mode: "merge")
        XCTAssertEqual(result.duplicates, 1)
        XCTAssertEqual(result.renamed, 1)
        XCTAssertEqual(try String(contentsOf: root.appendingPathComponent("New/notes.md"), encoding: .utf8), "new text", "The target's own file wins its name.")
        XCTAssertEqual(try String(contentsOf: root.appendingPathComponent("New/notes (из Old).md"), encoding: .utf8), "old text")
        XCTAssertEqual(try workspace.list(path: "New").count, 3)
        // The identical copy is not lost: it sits in Quarantine with the source.
        let quarantined = try XCTUnwrap(result.quarantinePath)
        XCTAssertEqual(try String(contentsOfFile: quarantined + "/same.md", encoding: .utf8), "same")
    }

    func testArchiveModeKeepsTheWholeFolderTogetherUnderTheTarget() throws {
        try put("Snap/a.md", "A")
        try put("Snap/deep/b.md", "B")
        try put("Main/docs/x.md", "X")
        let result = try workspace.merge(from: "Snap", to: "Main", mode: "archive")
        XCTAssertEqual(result.destination, "Main/archive/Snap")
        XCTAssertTrue(exists("Main/archive/Snap/a.md") && exists("Main/archive/Snap/deep/b.md"))
        XCTAssertFalse(exists("Snap"))
        XCTAssertNil(result.quarantinePath, "Nothing is left over to quarantine.")
        XCTAssertTrue(exists("Main/docs/x.md"))
    }

    func testPreviewCountsWithoutTouchingAnything() throws {
        try put("A/one.md", "1")
        try put("A/two.md", "2")
        try put("B/two.md", "different")
        let preview = try workspace.mergePreview(from: "A", to: "B", mode: "merge")
        XCTAssertEqual(preview.files, 2)
        XCTAssertEqual(preview.renamed, 1)
        XCTAssertEqual(preview.duplicates, 0)
        XCTAssertTrue(exists("A/one.md") && exists("A/two.md") && exists("B/two.md"))
        XCTAssertFalse(exists("B/one.md"))
    }

    func testMergeRefusesBadPairs() throws {
        try put("A/a.md", "1")
        try put("B/b.md", "2")
        try FileManager.default.createDirectory(at: root.appendingPathComponent("MyChatBot"), withIntermediateDirectories: true)
        XCTAssertThrowsError(try workspace.merge(from: "A", to: "A", mode: "merge"))
        XCTAssertThrowsError(try workspace.merge(from: "A", to: "Nope", mode: "merge"))
        XCTAssertThrowsError(try workspace.merge(from: "MyChatBot", to: "B", mode: "merge"))
        XCTAssertThrowsError(try workspace.merge(from: "A", to: "MyChatBot", mode: "merge"))
        XCTAssertThrowsError(try workspace.merge(from: "A/sub", to: "B", mode: "merge"))
        XCTAssertThrowsError(try workspace.merge(from: "A", to: "B", mode: "overwrite"))
        XCTAssertTrue(exists("A/a.md") && exists("B/b.md"), "A refused merge changes nothing.")
    }

    func testMergeIsBlockedWhenARunningServerPointsAtTheSource() throws {
        let guarded = try workspaceWithConfigs(codex: "[mcp_servers.x]\nargs = [\"/Users/u/Documents/АГЕНТЫ/Src/run.mjs\"]\n", claude: "{}")
        try put("Src/a.md", "1")
        try put("Dst/b.md", "2")
        XCTAssertThrowsError(try guarded.merge(from: "Src", to: "Dst", mode: "merge"))
        XCTAssertTrue(exists("Src/a.md"))
        XCTAssertEqual(try guarded.mergePreview(from: "Src", to: "Dst", mode: "merge").blocking.count, 1)
    }

    func testTwoConflictingFilesNeverLandOnTheSameName() throws {
        try put("S/a.md", "s1")
        try put("S/a (из S).md", "s2")
        try put("T/a.md", "t")
        let result = try workspace.merge(from: "S", to: "T", mode: "merge")
        XCTAssertEqual(result.files, 2)
        let names = Set(try workspace.list(path: "T").map(\.name))
        XCTAssertEqual(names.count, 3)
    }

    func testMergeReportsProgressThatEndsAtTheTotal() throws {
        try put("S/a.md", "1")
        try put("S/b.md", "2")
        try put("S/c.md", "3")
        try put("T/x.md", "x")
        final class Seen: @unchecked Sendable { var stages: [String] = []; var last: (Int, Int) = (0, 0) }
        let seen = Seen()
        let handle = AgentJobCenter.Handle(
            update: { stage, _, _, done, total in
                if seen.stages.last != stage { seen.stages.append(stage) }
                if stage == "moving" || stage == "finishing" { seen.last = (done, total) }
            },
            isCancelled: { false }
        )
        _ = try workspace.merge(from: "S", to: "T", mode: "merge", handle: handle)
        XCTAssertEqual(seen.stages, ["scanning", "moving", "finishing"])
        XCTAssertEqual(seen.last.0, seen.last.1)
        XCTAssertEqual(seen.last.1, 3, "One unit of work per file moved.")
    }

    func testCancellingStopsBetweenMovesAndLeavesAPartialLog() throws {
        for name in ["a", "b", "c"] { try put("S/\(name).md", name) }
        try put("T/x.md", "x")
        final class Counter: @unchecked Sendable { var moves = 0 }
        let counter = Counter()
        let handle = AgentJobCenter.Handle(
            update: { stage, _, current, _, _ in if stage == "moving", current != nil { counter.moves += 1 } },
            isCancelled: { counter.moves >= 1 }
        )
        XCTAssertThrowsError(try workspace.merge(from: "S", to: "T", mode: "merge", handle: handle)) { XCTAssertTrue($0 is AgentWorkspace.Cancelled) }
        XCTAssertTrue(exists("S"), "The source is not quarantined after a stop.")
        XCTAssertTrue(exists("S/MERGE-LOG-partial.json"))
        let total = ["a", "b", "c"].filter { exists("T/\($0).md") }.count + ["a", "b", "c"].filter { exists("S/\($0).md") }.count
        XCTAssertEqual(total, 3, "Every file is in exactly one of the two places.")
    }
}
