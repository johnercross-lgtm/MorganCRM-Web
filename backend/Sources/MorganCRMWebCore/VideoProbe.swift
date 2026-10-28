import AVFoundation
import CoreGraphics
import Foundation

/// Reads what Telegram needs to draw a video before it has downloaded it:
/// the upright frame size, the length and a small cover.
///
/// `inputVideo` sent with `width: 0, height: 0` reaches every client without
/// geometry, and Telegram apps then lay the video out in a guessed box —
/// a portrait clip comes out squeezed at the sides and stretched vertically.
enum VideoProbe {
    struct Info: Equatable {
        let width: Int
        let height: Int
        /// Whole seconds; 0 when the container does not say.
        let duration: Int
        let thumbnail: VideoNoteTranscoder.Thumbnail?
    }

    /// `nil` when macOS cannot read the file as video; the caller then sends
    /// it as before and lets Telegram decide.
    static func inspect(_ url: URL) async -> Info? {
        let asset = AVURLAsset(url: url)
        guard let track = try? await asset.loadTracks(withMediaType: .video).first,
              let (naturalSize, transform) = try? await track.load(.naturalSize, .preferredTransform)
        else { return nil }

        let size = VideoNoteTranscoder.orientedSize(naturalSize: naturalSize, preferredTransform: transform)
        guard size.width >= 1, size.height >= 1 else { return nil }

        let seconds = (try? await asset.load(.duration).seconds) ?? 0
        let thumbnail = try? await VideoNoteTranscoder.makeThumbnail(
            asset: asset,
            destination: url.deletingPathExtension().appendingPathExtension("thumb.jpg")
        )
        return Info(
            width: Int(size.width.rounded()),
            height: Int(size.height.rounded()),
            duration: wholeSeconds(seconds),
            thumbnail: thumbnail
        )
    }

    static func wholeSeconds(_ seconds: Double) -> Int {
        guard seconds.isFinite, seconds > 0 else { return 0 }
        return max(1, Int(seconds.rounded()))
    }

    /// The `inputVideo` object for TDLib. Pure, so the geometry it carries is
    /// unit-tested without a real file.
    static func inputVideo(file: [String: Any], info: Info?) -> [String: Any] {
        let thumbnail: Any = info?.thumbnail.map { thumb -> [String: Any] in
            [
                "@type": "inputThumbnail",
                "thumbnail": ["@type": "inputFileLocal", "path": thumb.url.path],
                "width": thumb.width,
                "height": thumb.height
            ]
        } ?? NSNull()
        return [
            "@type": "inputVideo",
            "video": file,
            "thumbnail": thumbnail,
            "cover": NSNull(),
            "start_timestamp": 0,
            "added_sticker_file_ids": [],
            "duration": info?.duration ?? 0,
            "width": info?.width ?? 0,
            "height": info?.height ?? 0,
            "supports_streaming": false
        ]
    }
}
