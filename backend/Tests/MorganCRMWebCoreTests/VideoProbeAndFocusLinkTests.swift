import AVFoundation
import Foundation
import XCTest
@testable import MorganCRMWebCore

/// A video sent from disk must carry its upright size, or Telegram clients
/// squeeze it into a guessed box.
final class VideoProbeTests: XCTestCase {
    func testInputVideoCarriesGeometryAndThumbnail() {
        let info = VideoProbe.Info(
            width: 1080, height: 1920, duration: 12,
            thumbnail: .init(url: URL(fileURLWithPath: "/tmp/clip.thumb.jpg"), width: 180, height: 320)
        )
        let video = VideoProbe.inputVideo(file: ["@type": "inputFileLocal", "path": "/tmp/clip.mp4"], info: info)
        XCTAssertEqual(video["@type"] as? String, "inputVideo")
        XCTAssertEqual(video["width"] as? Int, 1080)
        XCTAssertEqual(video["height"] as? Int, 1920)
        XCTAssertEqual(video["duration"] as? Int, 12)
        let thumbnail = video["thumbnail"] as? [String: Any]
        XCTAssertEqual(thumbnail?["@type"] as? String, "inputThumbnail")
        XCTAssertEqual(thumbnail?["width"] as? Int, 180)
        XCTAssertEqual((thumbnail?["thumbnail"] as? [String: Any])?["path"] as? String, "/tmp/clip.thumb.jpg")
    }

    func testUnreadableVideoFallsBackToTelegramDefaults() {
        let video = VideoProbe.inputVideo(file: ["@type": "inputFileLocal", "path": "/tmp/x.mp4"], info: nil)
        XCTAssertEqual(video["width"] as? Int, 0)
        XCTAssertEqual(video["height"] as? Int, 0)
        XCTAssertTrue(video["thumbnail"] is NSNull)
    }

    func testPortraitPhoneVideoIsMeasuredUpright() async throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("video-probe-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }

        // Phones store portrait clips as landscape frames plus a 90° rotation.
        let url = directory.appendingPathComponent("IMG_0001.mov")
        try await writeVideo(to: url, size: CGSize(width: 640, height: 360), seconds: 2.2,
                             transform: CGAffineTransform(rotationAngle: .pi / 2))

        let info = try XCTUnwrapAsync(await VideoProbe.inspect(url))
        XCTAssertEqual(info.width, 360)
        XCTAssertEqual(info.height, 640)
        XCTAssertEqual(info.duration, 2)
        let thumbnail = try XCTUnwrap(info.thumbnail)
        XCTAssertLessThan(thumbnail.width, thumbnail.height, "cover must be portrait too")
        XCTAssertLessThanOrEqual(max(thumbnail.width, thumbnail.height), 320)
    }

    func testNonVideoFileIsNotProbed() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("not-video-\(UUID().uuidString).mp4")
        try Data("hello".utf8).write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let info = await VideoProbe.inspect(url)
        XCTAssertNil(info)
    }

    private func XCTUnwrapAsync<T>(_ value: T?) throws -> T { try XCTUnwrap(value) }

    private func writeVideo(to url: URL, size: CGSize, seconds: Double, transform: CGAffineTransform) async throws {
        let writer = try AVAssetWriter(outputURL: url, fileType: .mov)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: Int(size.width),
            AVVideoHeightKey: Int(size.height)
        ])
        input.transform = transform
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: Int(size.width),
            kCVPixelBufferHeightKey as String: Int(size.height)
        ])
        writer.add(input)
        XCTAssertTrue(writer.startWriting())
        writer.startSession(atSourceTime: .zero)
        for index in 0..<Int(seconds * 30) {
            while !input.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(2)) }
            var buffer: CVPixelBuffer?
            CVPixelBufferPoolCreatePixelBuffer(nil, try XCTUnwrap(adaptor.pixelBufferPool), &buffer)
            let pixels = try XCTUnwrap(buffer)
            CVPixelBufferLockBaseAddress(pixels, [])
            memset(CVPixelBufferGetBaseAddress(pixels), Int32(index * 8 % 255), CVPixelBufferGetDataSize(pixels))
            CVPixelBufferUnlockBaseAddress(pixels, [])
            adaptor.append(pixels, withPresentationTime: CMTime(value: CMTimeValue(index), timescale: 30))
        }
        input.markAsFinished()
        await writer.finishWriting()
        XCTAssertEqual(writer.status, .completed, writer.error.map(String.init(describing:)) ?? "")
    }
}

/// Bookmarks pinned to the Focus sidebar live in the CRM store, apart from
/// any client.
final class FocusLinkTests: XCTestCase {
    private var directory: URL!

    override func setUpWithError() throws {
        directory = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("morgancrm-links-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: directory)
    }

    func testLinksPersistInOrderAndCanBeEditedAndRemoved() async throws {
        let databaseURL = directory.appendingPathComponent("CRM.sqlite")
        var repository = try CRMRepository(databaseURL: databaseURL)
        try await repository.initialize()

        let drive = try await repository.createFocusLink(title: "Drive", url: "https://drive.google.com/")
        let board = try await repository.createFocusLink(title: "Доска", url: "https://trello.com/b/1")
        _ = try await repository.updateFocusLink(id: drive.id, title: "Общий диск", url: nil)

        repository = try CRMRepository(databaseURL: databaseURL)
        try await repository.initialize()
        let stored = try await repository.focusLinks()
        XCTAssertEqual(stored.map(\.title), ["Общий диск", "Доска"])

        try await repository.deleteFocusLink(id: board.id)
        let remaining = try await repository.focusLinks()
        XCTAssertEqual(remaining.map(\.id), [drive.id])
    }

    func testEmptyTitleIsRejectedByTheStore() async throws {
        let repository = try CRMRepository(databaseURL: directory.appendingPathComponent("CRM.sqlite"))
        try await repository.initialize()
        do {
            _ = try await repository.createFocusLink(title: "  ", url: "https://example.com")
            XCTFail("an untitled bookmark must not be stored")
        } catch {}
    }

    func testSiteNameDropsWWW() {
        XCTAssertEqual(TelegramEngine.siteName(of: "https://www.notion.so/team"), "notion.so")
        XCTAssertEqual(TelegramEngine.siteName(of: "https://drive.google.com/x"), "drive.google.com")
    }
}
