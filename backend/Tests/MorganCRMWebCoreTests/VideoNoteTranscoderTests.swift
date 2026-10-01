import AVFoundation
import UniformTypeIdentifiers
import CoreVideo
import Foundation
import XCTest
@testable import MorganCRMWebCore

final class VideoNoteTranscoderTests: XCTestCase {

    // MARK: - TDLib request shape (checked against TDLib 1.8.67 td_api.tl)

    func testVideoNoteContentMatchesTDLibSchema() throws {
        let note = VideoNoteTranscoder.Output(
            video: URL(fileURLWithPath: "/tmp/note.mp4"),
            length: 384,
            duration: 9,
            thumbnail: .init(url: URL(fileURLWithPath: "/tmp/note.thumb.jpg"), width: 320, height: 320),
            sourceWidth: 1280,
            sourceHeight: 720
        )
        let content = TelegramEngine.videoNoteContent(note)

        XCTAssertEqual(content["@type"] as? String, "inputMessageVideoNote")
        XCTAssertTrue(content["self_destruct_type"] is NSNull)
        let videoNote = try XCTUnwrap(content["video_note"] as? [String: Any])
        XCTAssertEqual(videoNote["@type"] as? String, "inputVideoNote")
        XCTAssertEqual(videoNote["length"] as? Int, 384)
        XCTAssertEqual(videoNote["duration"] as? Int, 9)
        let file = try XCTUnwrap(videoNote["video_note"] as? [String: Any])
        XCTAssertEqual(file["@type"] as? String, "inputFileLocal")
        XCTAssertEqual(file["path"] as? String, "/tmp/note.mp4")
        let thumbnail = try XCTUnwrap(videoNote["thumbnail"] as? [String: Any])
        XCTAssertEqual(thumbnail["@type"] as? String, "inputThumbnail")
        XCTAssertEqual((thumbnail["thumbnail"] as? [String: Any])?["path"] as? String, "/tmp/note.thumb.jpg")
        XCTAssertEqual(thumbnail["width"] as? Int, 320)
        // The request must survive JSON encoding for td_json_client_send.
        XCTAssertNoThrow(try JSONSerialization.data(withJSONObject: content))
    }

    func testSettingsFollowTelegramSuggestionsWithinTDLibLimits() {
        XCTAssertEqual(
            VideoNoteTranscoder.Settings.fromTelegramOptions(length: 400, videoKbps: 1_000, audioKbps: 64),
            .init(length: 400, videoBitrate: 1_000_000, audioBitrate: 64_000)
        )
        // TDLib rejects length > 640 ("Wrong video note length").
        XCTAssertEqual(VideoNoteTranscoder.Settings.fromTelegramOptions(length: 1_080, videoKbps: nil, audioKbps: nil).length, 640)
        XCTAssertEqual(VideoNoteTranscoder.Settings.fromTelegramOptions(length: nil, videoKbps: nil, audioKbps: nil), .fallback)
        XCTAssertEqual(VideoNoteTranscoder.Settings.fromTelegramOptions(length: 385, videoKbps: nil, audioKbps: nil).length, 384)
    }

    func testDurationIsWholeSecondsWithinTelegramLimit() {
        XCTAssertEqual(VideoNoteTranscoder.wholeSeconds(8.51), 9)
        XCTAssertEqual(VideoNoteTranscoder.wholeSeconds(0.2), 1)
        XCTAssertEqual(VideoNoteTranscoder.wholeSeconds(.infinity), 1)
        XCTAssertEqual(VideoNoteTranscoder.wholeSeconds(75), 60)
    }

    // MARK: - Geometry

    func testCenterCropOfLandscapeFrameKeepsTheMiddleSquare() {
        let transform = VideoNoteTranscoder.centerCropTransform(
            naturalSize: CGSize(width: 1280, height: 720), preferredTransform: .identity, outputLength: 360
        )
        assertPoint(CGPoint(x: 280, y: 0).applying(transform), CGPoint(x: 0, y: 0))
        assertPoint(CGPoint(x: 1000, y: 720).applying(transform), CGPoint(x: 360, y: 360))
    }

    func testCenterCropOfRotatedPortraitFrameIsUpright() {
        // An iPhone-style portrait track: 1920x1080 stored, rotated 90°.
        let rotate = CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: 1080, ty: 0)
        let natural = CGSize(width: 1920, height: 1080)
        XCTAssertEqual(VideoNoteTranscoder.orientedSize(naturalSize: natural, preferredTransform: rotate),
                       CGSize(width: 1080, height: 1920))
        let transform = VideoNoteTranscoder.centerCropTransform(
            naturalSize: natural, preferredTransform: rotate, outputLength: 540
        )
        let corners = [CGPoint(x: 420, y: 0), CGPoint(x: 1500, y: 1080)].map { $0.applying(transform) }
        let xs = corners.map(\.x).sorted(), ys = corners.map(\.y).sorted()
        assertPoint(CGPoint(x: xs[0], y: ys[0]), .zero)
        assertPoint(CGPoint(x: xs[1], y: ys[1]), CGPoint(x: 540, y: 540))
    }

    // MARK: - Media serving

    func testOutgoingUploadsAreServable() {
        let roots = ["/data/Telegram/files/", "/data/Uploads/"]
        XCTAssertTrue(TelegramEngine.isServableMediaPath("/data/Uploads/ABC/telegram-video-note.mp4", roots: roots))
        XCTAssertTrue(TelegramEngine.isServableMediaPath("/data/Telegram/files/videos/1.mp4", roots: roots))
        XCTAssertFalse(TelegramEngine.isServableMediaPath("/data/Uploads/../CRM.sqlite", roots: roots))
        XCTAssertFalse(TelegramEngine.isServableMediaPath("/data/UploadsEvil/x.mp4", roots: ["/data/Uploads"]))
        XCTAssertFalse(TelegramEngine.isServableMediaPath("/etc/passwd", roots: roots))
    }

    // MARK: - End to end with a MediaRecorder-like fragmented MP4

    func testFragmentedLandscapeRecordingBecomesFaststartSquareMP4() async throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("video-note-tests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }

        let source = directory.appendingPathComponent("video-recorded.mp4")
        try await writeFragmentedVideo(to: source, size: CGSize(width: 640, height: 480), seconds: 1.5)
        XCTAssertTrue(topLevelBoxes(source).contains("moof"), "fixture must be fragmented like MediaRecorder output")

        let output = try await VideoNoteTranscoder.transcode(
            source: source,
            destination: directory.appendingPathComponent("telegram-video-note.mp4"),
            settings: .init(length: 384, videoBitrate: 600_000, audioBitrate: 64_000)
        )

        XCTAssertEqual(output.length, 384)
        XCTAssertEqual(output.duration, 2)
        XCTAssertEqual(output.sourceWidth, 640)
        XCTAssertEqual(output.sourceHeight, 480)

        let boxes = topLevelBoxes(output.video)
        XCTAssertFalse(boxes.contains("moof"), "Telegram needs a regular MP4, not fragments: \(boxes)")
        let moov = try XCTUnwrap(boxes.firstIndex(of: "moov"))
        let mdat = try XCTUnwrap(boxes.firstIndex(of: "mdat"))
        XCTAssertLessThan(moov, mdat, "moov must precede mdat (faststart)")

        let asset = AVURLAsset(url: output.video)
        let track = try await XCTUnwrapAsync(try await asset.loadTracks(withMediaType: .video).first)
        let (size, formats) = try await track.load(.naturalSize, .formatDescriptions)
        XCTAssertEqual(size, CGSize(width: 384, height: 384))
        XCTAssertEqual(formats.first.map(CMFormatDescriptionGetMediaSubType), kCMVideoCodecType_H264)
        let duration = try await asset.load(.duration).seconds
        XCTAssertEqual(duration, 1.5, accuracy: 0.2)

        let thumbnail = try XCTUnwrap(output.thumbnail)
        XCTAssertTrue(FileManager.default.fileExists(atPath: thumbnail.url.path))
        XCTAssertLessThanOrEqual(max(thumbnail.width, thumbnail.height), 320)
    }

    // MARK: - Helpers

    private func assertPoint(_ actual: CGPoint, _ expected: CGPoint, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(actual.x, expected.x, accuracy: 0.001, file: file, line: line)
        XCTAssertEqual(actual.y, expected.y, accuracy: 0.001, file: file, line: line)
    }

    private func XCTUnwrapAsync<T>(_ value: T?) async throws -> T { try XCTUnwrap(value) }

    private func topLevelBoxes(_ url: URL) -> [String] {
        guard let data = try? Data(contentsOf: url) else { return [] }
        var boxes: [String] = []
        var offset = 0
        while offset + 8 <= data.count {
            let size32 = data[offset..<offset + 4].reduce(0) { $0 << 8 | UInt64($1) }
            let type = String(bytes: data[offset + 4..<offset + 8], encoding: .ascii) ?? "?"
            var size = size32
            if size32 == 1, offset + 16 <= data.count {
                size = data[offset + 8..<offset + 16].reduce(0) { $0 << 8 | UInt64($1) }
            } else if size32 == 0 {
                size = UInt64(data.count - offset)
            }
            guard size >= 8 else { break }
            boxes.append(type)
            offset += Int(size)
        }
        return boxes
    }

    /// Writes an H.264 fragmented MP4 (init segment with an empty `moov`,
    /// then `moof`/`mdat` pairs), as Chrome/Safari MediaRecorder do.
    private func writeFragmentedVideo(to url: URL, size: CGSize, seconds: Double) async throws {
        let writer = AVAssetWriter(contentType: .mpeg4Movie)
        writer.outputFileTypeProfile = .mpeg4AppleHLS
        writer.preferredOutputSegmentInterval = CMTime(seconds: 0.5, preferredTimescale: 600)
        writer.initialSegmentStartTime = .zero
        let collector = SegmentCollector()
        writer.delegate = collector
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: Int(size.width),
            AVVideoHeightKey: Int(size.height)
        ])
        input.expectsMediaDataInRealTime = true
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: Int(size.width),
            kCVPixelBufferHeightKey as String: Int(size.height)
        ])
        writer.add(input)
        XCTAssertTrue(writer.startWriting())
        writer.startSession(atSourceTime: .zero)

        let frames = Int(seconds * 30)
        for index in 0..<frames {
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
        try collector.data.write(to: url)
    }
}

private final class SegmentCollector: NSObject, AVAssetWriterDelegate, @unchecked Sendable {
    private(set) var data = Data()

    func assetWriter(
        _ writer: AVAssetWriter,
        didOutputSegmentData segmentData: Data,
        segmentType: AVAssetSegmentType,
        segmentReport: AVAssetSegmentReport?
    ) {
        data.append(segmentData)
    }
}
