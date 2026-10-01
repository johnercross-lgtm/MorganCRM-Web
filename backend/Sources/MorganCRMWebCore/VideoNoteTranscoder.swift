import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Converts a browser recording (usually a fragmented MP4 from MediaRecorder,
/// with an empty `moov` and `mvhd.duration == 0`) into the file Telegram
/// accepts as a native round video note: a regular, faststart, square MP4
/// with H.264 video and AAC audio, plus a JPEG thumbnail.
///
/// The frame is a plain centre crop. Telegram clients draw the circle
/// themselves, so nothing is masked in the encoded picture.
enum VideoNoteTranscoder {
    struct Settings: Equatable {
        /// Side of the square output, in pixels; TDLib accepts 1...640.
        var length: Int
        var videoBitrate: Int
        var audioBitrate: Int

        static let maximumLength = 640
        static let maximumDuration = 60

        static let fallback = Settings(length: 384, videoBitrate: 1_000_000, audioBitrate: 64_000)

        /// Builds settings from the TDLib options `suggested_video_note_*`.
        /// Bitrates come in kbit/s; absent or nonsensical values fall back.
        static func fromTelegramOptions(length: Int?, videoKbps: Int?, audioKbps: Int?) -> Settings {
            var settings = fallback
            if let length, length >= 240 { settings.length = min(length, maximumLength) }
            if let videoKbps, (100...8_000).contains(videoKbps) { settings.videoBitrate = videoKbps * 1_000 }
            if let audioKbps, (16...320).contains(audioKbps) { settings.audioBitrate = audioKbps * 1_000 }
            // H.264 encoders want even dimensions.
            settings.length -= settings.length % 2
            return settings
        }
    }

    struct Output: Equatable {
        let video: URL
        let length: Int
        /// Whole seconds, 1...60, as `inputVideoNote.duration` expects.
        let duration: Int
        let thumbnail: Thumbnail?
        let sourceWidth: Int
        let sourceHeight: Int
    }

    struct Thumbnail: Equatable {
        let url: URL
        let width: Int
        let height: Int
    }

    enum TranscodeError: Error, LocalizedError {
        case noVideoTrack
        case unreadableSource(String)
        case writerFailed(String)

        var errorDescription: String? {
            switch self {
            case .noVideoTrack: "В записи нет видеодорожки."
            case .unreadableSource(let reason): "macOS не смог прочитать запись: \(reason)"
            case .writerFailed(let reason): "Не удалось подготовить MP4: \(reason)"
            }
        }
    }

    static func transcode(source: URL, destination: URL, settings: Settings) async throws -> Output {
        let asset = AVURLAsset(url: source, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        guard let videoTrack = try await asset.loadTracks(withMediaType: .video).first else {
            throw TranscodeError.noVideoTrack
        }
        let audioTrack = try await asset.loadTracks(withMediaType: .audio).first
        let (naturalSize, preferredTransform, nominalFrameRate) = try await videoTrack.load(
            .naturalSize, .preferredTransform, .nominalFrameRate
        )
        let assetDuration = try await asset.load(.duration)
        let orientedSize = orientedSize(naturalSize: naturalSize, preferredTransform: preferredTransform)
        guard orientedSize.width >= 2, orientedSize.height >= 2 else { throw TranscodeError.noVideoTrack }

        let length = min(settings.length, Int(min(orientedSize.width, orientedSize.height)) & ~1)
        let renderSize = CGSize(width: length, height: length)
        let frameRate = nominalFrameRate > 1 && nominalFrameRate <= 60 ? nominalFrameRate : 30

        let maximum = CMTime(seconds: Double(Settings.maximumDuration), preferredTimescale: 600)
        let timeRange: CMTimeRange
        if assetDuration.isValid, assetDuration.isNumeric, assetDuration > .zero {
            timeRange = CMTimeRange(start: .zero, duration: CMTimeMinimum(assetDuration, maximum))
        } else {
            timeRange = CMTimeRange(start: .zero, duration: maximum)
        }

        let instruction = AVMutableVideoCompositionInstruction()
        instruction.timeRange = CMTimeRange(start: .zero, duration: CMTimeMaximum(timeRange.duration, maximum))
        let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: videoTrack)
        layer.setTransform(
            centerCropTransform(naturalSize: naturalSize, preferredTransform: preferredTransform, outputLength: CGFloat(length)),
            at: .zero
        )
        instruction.layerInstructions = [layer]
        let composition = AVMutableVideoComposition()
        composition.renderSize = renderSize
        composition.frameDuration = CMTime(value: 1, timescale: CMTimeScale(frameRate.rounded()))
        composition.instructions = [instruction]

        let reader: AVAssetReader
        do { reader = try AVAssetReader(asset: asset) } catch {
            throw TranscodeError.unreadableSource(error.localizedDescription)
        }
        reader.timeRange = timeRange

        let videoOutput = AVAssetReaderVideoCompositionOutput(
            videoTracks: [videoTrack],
            videoSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange]
        )
        videoOutput.videoComposition = composition
        videoOutput.alwaysCopiesSampleData = false
        guard reader.canAdd(videoOutput) else { throw TranscodeError.unreadableSource("video output") }
        reader.add(videoOutput)

        var audioOutput: AVAssetReaderTrackOutput?
        if let audioTrack {
            let output = AVAssetReaderTrackOutput(track: audioTrack, outputSettings: [
                AVFormatIDKey: kAudioFormatLinearPCM,
                AVLinearPCMBitDepthKey: 16,
                AVLinearPCMIsFloatKey: false,
                AVLinearPCMIsBigEndianKey: false,
                AVLinearPCMIsNonInterleaved: false,
                AVSampleRateKey: 48_000,
                AVNumberOfChannelsKey: 1
            ])
            output.alwaysCopiesSampleData = false
            if reader.canAdd(output) {
                reader.add(output)
                audioOutput = output
            }
        }

        try? FileManager.default.removeItem(at: destination)
        let writer: AVAssetWriter
        do { writer = try AVAssetWriter(outputURL: destination, fileType: .mp4) } catch {
            throw TranscodeError.writerFailed(error.localizedDescription)
        }
        // Puts `moov` before `mdat` (faststart): a regular, non-fragmented MP4.
        writer.shouldOptimizeForNetworkUse = true

        let videoInput = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: length,
            AVVideoHeightKey: length,
            AVVideoScalingModeKey: AVVideoScalingModeResizeAspectFill,
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: settings.videoBitrate,
                AVVideoProfileLevelKey: AVVideoProfileLevelH264MainAutoLevel,
                AVVideoMaxKeyFrameIntervalKey: Int(frameRate.rounded()),
                AVVideoAllowFrameReorderingKey: false
            ]
        ])
        videoInput.expectsMediaDataInRealTime = false
        guard writer.canAdd(videoInput) else { throw TranscodeError.writerFailed("video input") }
        writer.add(videoInput)

        var audioInput: AVAssetWriterInput?
        if audioOutput != nil {
            let input = AVAssetWriterInput(mediaType: .audio, outputSettings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: 48_000,
                AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: settings.audioBitrate
            ])
            input.expectsMediaDataInRealTime = false
            if writer.canAdd(input) {
                writer.add(input)
                audioInput = input
            }
        }

        guard reader.startReading() else {
            throw TranscodeError.unreadableSource(reader.error?.localizedDescription ?? "unknown")
        }
        guard writer.startWriting() else {
            reader.cancelReading()
            throw TranscodeError.writerFailed(writer.error?.localizedDescription ?? "unknown")
        }
        writer.startSession(atSourceTime: timeRange.start)

        async let videoDone: Void = pump(from: videoOutput, to: videoInput, label: "video")
        if let audioOutput, let audioInput {
            async let audioDone: Void = pump(from: audioOutput, to: audioInput, label: "audio")
            _ = await (videoDone, audioDone)
        } else {
            await videoDone
        }

        if reader.status == .failed {
            writer.cancelWriting()
            throw TranscodeError.unreadableSource(reader.error?.localizedDescription ?? "unknown")
        }
        await writer.finishWriting()
        guard writer.status == .completed else {
            throw TranscodeError.writerFailed(writer.error?.localizedDescription ?? "status \(writer.status.rawValue)")
        }

        let result = AVURLAsset(url: destination)
        let encodedDuration = try await result.load(.duration).seconds
        let thumbnail = try? await makeThumbnail(
            asset: result,
            destination: destination.deletingPathExtension().appendingPathExtension("thumb.jpg")
        )
        return Output(
            video: destination,
            length: length,
            duration: wholeSeconds(encodedDuration),
            thumbnail: thumbnail,
            sourceWidth: Int(orientedSize.width),
            sourceHeight: Int(orientedSize.height)
        )
    }

    // MARK: - Geometry (pure, unit-tested)

    static func orientedSize(naturalSize: CGSize, preferredTransform: CGAffineTransform) -> CGSize {
        let rect = CGRect(origin: .zero, size: naturalSize).applying(preferredTransform)
        return CGSize(width: abs(rect.width), height: abs(rect.height))
    }

    /// Rotates the frame upright, takes the centred square and scales it to
    /// `outputLength`. No mask: the corners stay in the picture.
    static func centerCropTransform(
        naturalSize: CGSize,
        preferredTransform: CGAffineTransform,
        outputLength: CGFloat
    ) -> CGAffineTransform {
        let rotated = CGRect(origin: .zero, size: naturalSize).applying(preferredTransform)
        let upright = preferredTransform.concatenating(
            CGAffineTransform(translationX: -rotated.minX, y: -rotated.minY)
        )
        let width = abs(rotated.width)
        let height = abs(rotated.height)
        let side = min(width, height)
        let scale = outputLength / side
        return upright
            .concatenating(CGAffineTransform(translationX: -(width - side) / 2, y: -(height - side) / 2))
            .concatenating(CGAffineTransform(scaleX: scale, y: scale))
    }

    static func wholeSeconds(_ seconds: Double) -> Int {
        guard seconds.isFinite, seconds > 0 else { return 1 }
        return min(Settings.maximumDuration, max(1, Int(seconds.rounded())))
    }

    // MARK: - Private

    private static func pump(
        from output: AVAssetReaderOutput,
        to input: AVAssetWriterInput,
        label: String
    ) async {
        let queue = DispatchQueue(label: "morgancrm.video-note.\(label)")
        let box = UncheckedBox((output, input))
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            box.value.1.requestMediaDataWhenReady(on: queue) {
                let (output, input) = box.value
                while input.isReadyForMoreMediaData {
                    guard let sample = output.copyNextSampleBuffer() else {
                        input.markAsFinished()
                        continuation.resume()
                        return
                    }
                    if !input.append(sample) {
                        input.markAsFinished()
                        continuation.resume()
                        return
                    }
                }
            }
        }
    }

    private static func makeThumbnail(asset: AVAsset, destination: URL) async throws -> Thumbnail {
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 320, height: 320)
        let (image, _) = try await generator.image(at: CMTime(seconds: 0.1, preferredTimescale: 600))
        guard let target = CGImageDestinationCreateWithURL(
            destination as CFURL, UTType.jpeg.identifier as CFString, 1, nil
        ) else { throw TranscodeError.writerFailed("thumbnail") }
        CGImageDestinationAddImage(target, image, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
        guard CGImageDestinationFinalize(target) else { throw TranscodeError.writerFailed("thumbnail") }
        return Thumbnail(url: destination, width: image.width, height: image.height)
    }
}

private final class UncheckedBox<Value>: @unchecked Sendable {
    let value: Value
    init(_ value: Value) { self.value = value }
}
