import Foundation
import XCTest
@testable import MorganCRMWebCore

/// A chat history export must read like the chat: authors, times, replies,
/// files, and nothing a browser or Excel would misread.
final class ChatExportRendererTests: XCTestCase {
    private func message(_ id: String, _ text: String, at seconds: TimeInterval, outgoing: Bool = false,
                         sender: String? = "Анна", reply: String? = nil, media: String? = nil, service: String? = nil) throws -> MessageDTO {
        var object: [String: Any] = [
            "id": id, "chatID": "7", "text": text, "date": seconds, "isOutgoing": outgoing, "sendingState": "sent",
            "mentions": [], "mentionsMe": false, "reactions": [],
        ]
        if let sender { object["senderName"] = sender }
        if let reply { object["replyToMessageID"] = reply }
        if let service { object["serviceText"] = service }
        if let media { object["media"] = ["kind": "photo", "fileID": media, "name": "снимок.jpg", "mimeType": "image/jpeg"] }
        let data = try JSONSerialization.data(withJSONObject: object)
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .secondsSince1970
        return try decoder.decode(MessageDTO.self, from: data)
    }

    func testTextKeepsAuthorsRepliesAndFiles() throws {
        let messages = [
            try message("1", "Привет", at: 1_800_000_000),
            try message("2", "Смотри", at: 1_800_000_060, outgoing: true, reply: "1", media: "55"),
        ]
        let text = ChatExportRenderer.text(chatTitle: "Анна", messages: messages, media: ["55": "media/снимок.jpg"])
        XCTAssertTrue(text.hasPrefix("История чата «Анна»\n"))
        XCTAssertTrue(text.contains("Сообщений: 2"))
        XCTAssertTrue(text.contains("] Анна: Привет"))
        XCTAssertTrue(text.contains("] Вы (в ответ на #1): [Фото: снимок.jpg → media/снимок.jpg]\nСмотри"))
    }

    func testCSVIsExcelFriendly() throws {
        let csv = ChatExportRenderer.csv(messages: [try message("1", "Цена \"под ключ\"; 5", at: 1_800_000_000)], media: [:])
        XCTAssertTrue(csv.hasPrefix("\u{FEFF}id;Дата;Автор"))
        XCTAssertTrue(csv.contains("\"Цена \"\"под ключ\"\"; 5\""))
        XCTAssertTrue(csv.hasSuffix("\r\n"))
    }

    func testHTMLEscapesTextLinksURLsAndPointsRepliesAtTheirMessage() throws {
        let messages = [
            try message("1", "<b>не жирный</b> https://example.com/a?b=1&c=2", at: 1_800_000_000),
            try message("2", "Ок", at: 1_800_000_060, outgoing: true, reply: "1"),
            try message("3", "", at: 1_800_000_070, sender: nil, service: "Анна вошла в группу"),
        ]
        let html = ChatExportRenderer.html(chatTitle: "Анна & Ко", messages: messages, media: [:])
        XCTAssertTrue(html.contains("<title>Анна &amp; Ко — история</title>"))
        XCTAssertTrue(html.contains("&lt;b&gt;не жирный&lt;/b&gt;"))
        XCTAssertFalse(html.contains("<b>не жирный</b>"))
        XCTAssertTrue(html.contains("<a href=\"https://example.com/a?b=1&amp;c=2\""))
        XCTAssertTrue(html.contains("class=\"reply\" href=\"#m1\""))
        XCTAssertTrue(html.contains("<div class=\"service\">Анна вошла в группу"))
    }

    func testJSONCarriesFilePaths() throws {
        let json = ChatExportRenderer.json(chatTitle: "Анна", chatID: "7", messages: [try message("1", "Фото", at: 1_800_000_000, media: "55")], media: ["55": "media/a.jpg"])
        let object = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any]
        let first = (object?["messages"] as? [[String: Any]])?.first
        XCTAssertEqual((first?["media"] as? [String: Any])?["file"] as? String, "media/a.jpg")
        XCTAssertEqual((object?["chat"] as? [String: String])?["title"], "Анна")
    }

    func testFileNamesAreSafeAndUnique() throws {
        let base = ChatExportRenderer.baseName(chatTitle: "A/B: \"C\"", messages: [try message("1", "x", at: 1_800_000_000)])
        XCTAssertFalse(base.contains("/"))
        XCTAssertFalse(base.contains(":"))
        XCTAssertTrue(base.hasPrefix("A B"))
        var used = Set<String>()
        XCTAssertEqual(ChatExportRenderer.uniqueFileName("photo.jpg", used: &used), "photo.jpg")
        XCTAssertEqual(ChatExportRenderer.uniqueFileName("PHOTO.jpg", used: &used), "PHOTO (2).jpg")
        XCTAssertEqual(ChatExportRenderer.uniqueFileName("../x", used: &used), ".._x")
    }
}

final class TranslationParsingTests: XCTestCase {
    func testParsesJoinedSegmentsAndDetectedLanguage() {
        let json = #"[[["Привет, ","Hello, ",null,null,1],["мир","world",null,null,1]],null,"en"]"#
        let result = TranslationService.parse(Data(json.utf8))
        XCTAssertEqual(result?.text, "Привет, мир")
        XCTAssertEqual(result?.detected, "en")
        XCTAssertNil(TranslationService.parse(Data("[]".utf8)))
    }
}

final class ChatExportFilesTests: XCTestCase {
    func testKindsGroupIntoWhatAPersonAsksFor() {
        XCTAssertEqual(ChatExportFiles.group(of: "photo"), "photo")
        XCTAssertEqual(ChatExportFiles.group(of: "videoNote"), "video")
        XCTAssertEqual(ChatExportFiles.group(of: "video"), "video")
        XCTAssertEqual(ChatExportFiles.group(of: "voice"), "audio")
        XCTAssertEqual(ChatExportFiles.group(of: "audio"), "audio")
        XCTAssertEqual(ChatExportFiles.group(of: "document"), "document")
        XCTAssertNil(ChatExportFiles.group(of: "sticker"))
    }

    func testNeverOverwritesAnExistingFile() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        XCTAssertEqual(ChatExportFiles.freeDestination(for: "фото.jpg", in: folder).lastPathComponent, "фото.jpg")
        try Data().write(to: folder.appendingPathComponent("фото.jpg"))
        XCTAssertEqual(ChatExportFiles.freeDestination(for: "фото.jpg", in: folder).lastPathComponent, "фото 2.jpg")
        try Data().write(to: folder.appendingPathComponent("фото 2.jpg"))
        XCTAssertEqual(ChatExportFiles.freeDestination(for: "фото.jpg", in: folder).lastPathComponent, "фото 3.jpg")
        XCTAssertEqual(ChatExportFiles.freeDestination(for: "README", in: folder).lastPathComponent, "README")
    }

    func testOnlyAbsoluteWritableFoldersAreAccepted() throws {
        XCTAssertNoThrow(try ChatExportFiles.validateFolder(NSTemporaryDirectory()))
        XCTAssertThrowsError(try ChatExportFiles.validateFolder("relative/path"))
        XCTAssertThrowsError(try ChatExportFiles.validateFolder("/definitely/not/here"))
    }

    func testRequestWithoutFormatDefaultsToHTMLAndReadsFilesOnlyOptions() throws {
        let json = #"{"filesOnly":true,"kinds":["photo"],"saveTo":"/tmp","subfolder":true,"messageIDs":["1"]}"#
        let input = try JSONDecoder().decode(ChatExportInput.self, from: Data(json.utf8))
        XCTAssertEqual(input.format, .html)
        XCTAssertEqual(input.filesOnly, true)
        XCTAssertEqual(input.kinds, ["photo"])
        XCTAssertEqual(input.saveTo, "/tmp")
        XCTAssertEqual(input.subfolder, true)
    }

    func testCommonFoldersListOnlyThoseThatExist() throws {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: home.appendingPathComponent("Downloads"), withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: home) }
        XCTAssertEqual(SystemFolders.common(home: home).map(\.title), ["Загрузки"])
    }
}
