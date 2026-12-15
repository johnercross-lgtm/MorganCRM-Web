import Foundation

struct TelegramMediaFile: Hashable, Identifiable {
    let id: Int64
    var name: String
    var mimeType: String
    var expectedSize: Int64
    var downloadedSize: Int64
    var localPath: String?
    var isDownloading: Bool
    var isDownloaded: Bool
    var canBeDownloaded: Bool

    var localURL: URL? {
        guard let localPath, localPath.isEmpty == false else { return nil }
        return URL(fileURLWithPath: localPath)
    }

    func withSuggestedType(name: String, mimeType: String) -> TelegramMediaFile {
        TelegramMediaFile(
            id: id,
            name: self.name == "Telegram media" ? name : self.name,
            mimeType: self.mimeType == "application/octet-stream" ? mimeType : self.mimeType,
            expectedSize: expectedSize,
            downloadedSize: downloadedSize,
            localPath: localPath,
            isDownloading: isDownloading,
            isDownloaded: isDownloaded,
            canBeDownloaded: canBeDownloaded
        )
    }

    static func fromFileObject(_ object: [String: Any]) -> TelegramMediaFile? {
        guard let id = object.int64(forKey: "id") else { return nil }
        let local = object.dictionary(forKey: "local") ?? [:]
        let remote = object.dictionary(forKey: "remote") ?? [:]
        return TelegramMediaFile(
            id: id,
            name: object.string(forKey: "file_name") ?? "Telegram media",
            mimeType: object.string(forKey: "mime_type") ?? "application/octet-stream",
            expectedSize: object.int64(forKey: "expected_size") ?? object.int64(forKey: "size") ?? 0,
            downloadedSize: local.int64(forKey: "downloaded_size") ?? 0,
            localPath: local.string(forKey: "path").flatMap { $0.isEmpty ? nil : $0 },
            isDownloading: local.bool(forKey: "is_downloading_active") ?? false,
            isDownloaded: local.bool(forKey: "is_downloading_completed") ?? false,
            canBeDownloaded: local.bool(forKey: "can_be_downloaded") ?? remote.bool(forKey: "is_available") ?? true
        )
    }

    /// A TDLib reply that carries a file, whichever shape it arrives in.
    ///
    /// `downloadFile` answers with the file object itself; `updateFile` wraps it
    /// in a `file` member. Reading only the member — which a `downloadFile`
    /// reply never has — is what used to fail the first tap on every photo and
    /// voice message.
    static func fromDownloadResponse(_ response: [String: Any]) -> TelegramMediaFile? {
        fromFileObject(response.dictionary(forKey: "file") ?? response)
    }

    func merging(_ update: TelegramMediaFile) -> TelegramMediaFile {
        guard id == update.id else { return self }
        return TelegramMediaFile(
            id: id,
            name: update.name == "Telegram media" ? name : update.name,
            mimeType: update.mimeType == "application/octet-stream" ? mimeType : update.mimeType,
            expectedSize: update.expectedSize > 0 ? update.expectedSize : expectedSize,
            downloadedSize: update.downloadedSize,
            localPath: update.localPath ?? localPath,
            isDownloading: update.isDownloading,
            isDownloaded: update.isDownloaded || isDownloaded,
            canBeDownloaded: update.canBeDownloaded
        )
    }
}

/// One rendition of a photo, with the dimensions TDLib reports for it.
struct TelegramPhotoSize: Hashable {
    let file: TelegramMediaFile
    let width: Int
    let height: Int
}

struct TelegramPhotoMedia: Hashable {
    let sizes: [TelegramPhotoSize]

    var files: [TelegramMediaFile] { sizes.map(\.file) }

    /// Full quality, for the preview overlay and for saving.
    var displayFile: TelegramMediaFile? {
        files.max { $0.expectedSize < $1.expectedSize }
    }

    /// What a bubble shows. The smallest rendition still sharp at bubble width,
    /// so a screenful of photos costs a few hundred kilobytes rather than tens
    /// of megabytes. Falls back to the largest when TDLib gave no dimensions.
    var previewFile: TelegramMediaFile? {
        let ordered = sizes.sorted { lhs, rhs in
            lhs.width == rhs.width
                ? lhs.file.expectedSize < rhs.file.expectedSize
                : lhs.width < rhs.width
        }
        return (ordered.first { $0.width >= Self.previewWidth } ?? ordered.last)?.file
    }

    /// Width divided by height, from the largest rendition that reported both.
    var aspectRatio: CGFloat? {
        guard let size = sizes.filter({ $0.width > 0 && $0.height > 0 }).max(by: { $0.width < $1.width })
        else { return nil }
        return CGFloat(size.width) / CGFloat(size.height)
    }

    /// Bubble width is 300 pt, so this covers a Retina screen with room to spare.
    static let previewWidth = 640
}

/// Telegram's own speech-to-text for a voice note or video note (Premium).
struct TelegramTranscript: Hashable {
    enum State: String, Hashable { case pending, text, error }
    let state: State
    /// Final text, or the part recognised so far while `pending`.
    let text: String
    let error: String?

    static func from(_ result: [String: Any]?) -> TelegramTranscript? {
        guard let result else { return nil }
        switch result.string(forKey: "@type") {
        case "speechRecognitionResultPending":
            return TelegramTranscript(state: .pending, text: result.string(forKey: "partial_text") ?? "", error: nil)
        case "speechRecognitionResultText":
            return TelegramTranscript(state: .text, text: result.string(forKey: "text") ?? "", error: nil)
        case "speechRecognitionResultError":
            let message = result.dictionary(forKey: "error")?.string(forKey: "message")
            return TelegramTranscript(state: .error, text: "", error: message ?? "Не удалось распознать речь.")
        default:
            return nil
        }
    }
}

struct TelegramVoiceMedia: Hashable {
    let file: TelegramMediaFile
    let duration: TimeInterval
    let waveform: [UInt8]
    var transcript: TelegramTranscript? = nil
}

struct TelegramVideoNoteMedia: Hashable {
    let file: TelegramMediaFile
    let duration: TimeInterval
    /// TDLib's video-note side length in pixels; video notes are square.
    let length: Int
    var transcript: TelegramTranscript? = nil
}

struct TelegramVideoMedia: Hashable {
    let file: TelegramMediaFile
    let duration: TimeInterval
    let width: Int
    let height: Int

    var aspectRatio: CGFloat? {
        guard width > 0, height > 0 else { return nil }
        return CGFloat(width) / CGFloat(height)
    }
}

/// Any attachment that is simply a file: a PDF, an archive, a spreadsheet.
struct TelegramDocumentMedia: Hashable {
    let file: TelegramMediaFile
    let fileName: String
    let mimeType: String

    /// Roughly what Finder shows, and enough to tell a 2 KB note from a 2 GB
    /// archive before deciding to download it.
    var sizeLabel: String? {
        let bytes = file.expectedSize
        guard bytes > 0 else { return nil }
        return ByteCountFormatter.string(fromByteCount: bytes, countStyle: .file)
    }

    var symbolName: String {
        if mimeType.hasPrefix("image/") { return "photo" }
        if mimeType.hasPrefix("video/") { return "film" }
        if mimeType.hasPrefix("audio/") { return "waveform" }
        if mimeType.contains("pdf") { return "doc.richtext" }
        if mimeType.contains("zip") || mimeType.contains("compressed") { return "doc.zipper" }
        if mimeType.contains("sheet") || mimeType.contains("excel") || mimeType.contains("csv") {
            return "tablecells"
        }
        return "doc"
    }
}

/// A finished call, as Telegram reports it afterwards.
///
/// There is no file here — a call leaves no media behind — but it is a message
/// content like any other, and it belongs in the same enum so the conversation
/// can draw it as its own bubble rather than as the word "Звонок".
struct TelegramCallMedia: Hashable {
    /// Why the call ended. TDLib 1.8.67's `CallDiscardReason`, one to one.
    enum DiscardReason: Hashable {
        /// `callDiscardReasonEmpty` — Telegram does not say.
        case unknown
        case missed
        case declined
        case disconnected
        case hungUp
        case upgradedToGroupCall

        static func from(_ type: String?) -> DiscardReason {
            switch type {
            case "callDiscardReasonMissed": .missed
            case "callDiscardReasonDeclined": .declined
            case "callDiscardReasonDisconnected": .disconnected
            case "callDiscardReasonHungUp": .hungUp
            case "callDiscardReasonUpgradeToGroupCall": .upgradedToGroupCall
            default: .unknown
            }
        }
    }

    let isVideo: Bool
    /// Zero for a call that never connected.
    let duration: TimeInterval
    let discardReason: DiscardReason
}

enum TelegramMessageMedia: Hashable {
    case photo(TelegramPhotoMedia)
    case voice(TelegramVoiceMedia)
    case video(TelegramVideoMedia)
    case videoNote(TelegramVideoNoteMedia)
    case document(TelegramDocumentMedia)
    case call(TelegramCallMedia)
    case unsupported(label: String)

    static func fromContent(_ content: [String: Any]) -> TelegramMessageMedia? {
        switch content.string(forKey: "@type") {
        case "messageCall":
            return .call(TelegramCallMedia(
                isVideo: content.bool(forKey: "is_video") ?? false,
                duration: TimeInterval(content.int(forKey: "duration") ?? 0),
                discardReason: TelegramCallMedia.DiscardReason.from(
                    content.dictionary(forKey: "discard_reason")?.string(forKey: "@type")
                )
            ))
        case "messagePhoto":
            guard let photo = content.dictionary(forKey: "photo") else { return .unsupported(label: "Фото") }
            let sizes = (photo.array(forKey: "sizes") ?? [])
                .compactMap { $0 as? [String: Any] }
                .compactMap { entry -> TelegramPhotoSize? in
                    guard let file = entry.dictionary(forKey: "photo").flatMap(TelegramMediaFile.fromFileObject)
                    else { return nil }
                    return TelegramPhotoSize(
                        file: file.withSuggestedType(name: "photo-\(file.id).jpg", mimeType: "image/jpeg"),
                        width: entry.int(forKey: "width") ?? 0,
                        height: entry.int(forKey: "height") ?? 0
                    )
                }
            return sizes.isEmpty ? .unsupported(label: "Фото") : .photo(TelegramPhotoMedia(sizes: sizes))
        case "messageVoiceNote":
            guard let voice = content.dictionary(forKey: "voice_note"),
                  let parsedFile = voice.dictionary(forKey: "voice").flatMap({ TelegramMediaFile.fromFileObject($0) }) else {
                return .unsupported(label: "Голосовое сообщение")
            }
            let file = parsedFile.withSuggestedType(name: "voice-\(parsedFile.id).ogg", mimeType: "audio/ogg")
            let encoded = voice.string(forKey: "waveform")
            let waveform = encoded.flatMap { Data(base64Encoded: $0) }.map { Array($0) } ?? []
            return .voice(TelegramVoiceMedia(
                file: file,
                duration: TimeInterval(voice.int(forKey: "duration") ?? 0),
                waveform: waveform,
                transcript: TelegramTranscript.from(voice.dictionary(forKey: "speech_recognition_result"))
            ))
        case "messageVideoNote":
            guard let videoNote = content.dictionary(forKey: "video_note"),
                  let parsedFile = videoNote.dictionary(forKey: "video").flatMap(TelegramMediaFile.fromFileObject)
            else { return .unsupported(label: "Видеосообщение") }
            return .videoNote(TelegramVideoNoteMedia(
                file: parsedFile.withSuggestedType(
                    name: "video-note-\(parsedFile.id).mp4",
                    mimeType: "video/mp4"
                ),
                duration: TimeInterval(videoNote.int(forKey: "duration") ?? 0),
                length: videoNote.int(forKey: "length") ?? 0,
                transcript: TelegramTranscript.from(videoNote.dictionary(forKey: "speech_recognition_result"))
            ))
        case "messageDocument":
            guard let document = content.dictionary(forKey: "document"),
                  let parsed = document.dictionary(forKey: "document").flatMap(TelegramMediaFile.fromFileObject)
            else { return .unsupported(label: "Файл") }
            let name = document.string(forKey: "file_name") ?? "Файл"
            let mime = document.string(forKey: "mime_type") ?? "application/octet-stream"
            return .document(TelegramDocumentMedia(
                file: parsed.withSuggestedType(name: name, mimeType: mime),
                fileName: name,
                mimeType: mime
            ))
        case "messageVideo":
            guard let video = content.dictionary(forKey: "video"),
                  let parsedFile = video.dictionary(forKey: "video").flatMap(TelegramMediaFile.fromFileObject)
            else { return .unsupported(label: "Видео") }
            let fileName = video.string(forKey: "file_name") ?? "video-\(parsedFile.id).mp4"
            let mimeType = video.string(forKey: "mime_type") ?? "video/mp4"
            return .video(TelegramVideoMedia(
                file: parsedFile.withSuggestedType(name: fileName, mimeType: mimeType),
                duration: TimeInterval(video.int(forKey: "duration") ?? 0),
                width: video.int(forKey: "width") ?? 0,
                height: video.int(forKey: "height") ?? 0
            ))
        case "messageAnimation": return .unsupported(label: "Анимация")
        case "messageAudio":
            // A music/audio file: playable, so it travels as a document with an audio type.
            guard let audio = content.dictionary(forKey: "audio"),
                  let parsed = audio.dictionary(forKey: "audio").flatMap(TelegramMediaFile.fromFileObject)
            else { return .unsupported(label: "Аудио") }
            let titled = [audio.string(forKey: "performer"), audio.string(forKey: "title")]
                .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " — ")
            let fileName = audio.string(forKey: "file_name").flatMap { $0.isEmpty ? nil : $0 }
                ?? (titled.isEmpty ? "audio-\(parsed.id).mp3" : "\(titled).mp3")
            let mime = audio.string(forKey: "mime_type").flatMap { $0.isEmpty ? nil : $0 } ?? "audio/mpeg"
            return .document(TelegramDocumentMedia(
                file: parsed.withSuggestedType(name: fileName, mimeType: mime),
                fileName: fileName,
                mimeType: mime
            ))
        case "messageSticker": return .unsupported(label: "Стикер")
        default: return nil
        }
    }
}

/// What a finished call reads as.
///
/// Who called whom is carried by the direction, the way Telegram carries it:
/// the conversation names the other party, and "исходящий"/"входящий" says
/// which way it went. The time is the message's own timestamp, so it is the
/// ordinary one every other bubble already shows.
///
/// Pure on purpose — which of the four things a call was is a rule, and a rule
/// can be checked without a Telegram session.
enum TelegramCallSummary {
    enum Outcome: Hashable {
        case outgoing
        case incoming
        /// Called, and nobody picked up.
        case cancelled
        /// Was called, and did not pick up.
        case missed

        var isAnswered: Bool { self == .outgoing || self == .incoming }
    }

    /// Telegram's own reading: a call that never connected is "отменённый" for
    /// whoever placed it and "пропущенный" for whoever did not answer. A
    /// declined call is the same event seen from the two ends, so it maps the
    /// same way.
    static func outcome(
        isOutgoing: Bool,
        discardReason: TelegramCallMedia.DiscardReason
    ) -> Outcome {
        switch discardReason {
        case .missed, .declined:
            return isOutgoing ? .cancelled : .missed
        case .unknown, .disconnected, .hungUp, .upgradedToGroupCall:
            return isOutgoing ? .outgoing : .incoming
        }
    }

    static func title(for media: TelegramCallMedia, isOutgoing: Bool) -> String {
        let noun = media.isVideo ? "видеозвонок" : "звонок"
        switch outcome(isOutgoing: isOutgoing, discardReason: media.discardReason) {
        case .outgoing: return "Исходящий \(noun)"
        case .incoming: return "Входящий \(noun)"
        case .cancelled: return "Отменённый \(noun)"
        case .missed: return "Пропущенный \(noun)"
        }
    }

    /// `nil` for a call that never connected — "0 с" is not a duration, it is
    /// the absence of one, and the title already says so.
    static func durationText(_ duration: TimeInterval) -> String? {
        let total = Int(duration.rounded())
        guard total > 0 else { return nil }
        let hours = total / 3600
        let minutes = (total % 3600) / 60
        let seconds = total % 60
        // Abbreviations rather than whole words: Russian would need three
        // plural forms for each unit, and a call bubble is not the place.
        if hours > 0 {
            return minutes > 0 ? "\(hours) ч \(minutes) мин" : "\(hours) ч"
        }
        if minutes > 0 {
            return seconds > 0 ? "\(minutes) мин \(seconds) с" : "\(minutes) мин"
        }
        return "\(seconds) с"
    }

    /// The one-line form the chat list and a reply preview use.
    static func previewText(for media: TelegramCallMedia, isOutgoing: Bool) -> String {
        let title = title(for: media, isOutgoing: isOutgoing)
        guard let duration = durationText(media.duration) else { return title }
        return "\(title) · \(duration)"
    }

    static func symbolName(for media: TelegramCallMedia, isOutgoing: Bool) -> String {
        let outcome = outcome(isOutgoing: isOutgoing, discardReason: media.discardReason)
        if media.isVideo { return outcome.isAnswered ? "video.fill" : "video.slash.fill" }
        switch outcome {
        case .outgoing: return "phone.arrow.up.right.fill"
        case .incoming: return "phone.arrow.down.left.fill"
        case .cancelled, .missed: return "phone.down.fill"
        }
    }
}

/// TDLib stores the 5-bit voice amplitudes packed into a base64 byte string.
extension TelegramVoiceMedia {
    var waveformHeights: [CGFloat] {
        guard waveform.isEmpty == false else {
            return (0..<32).map { index in
                CGFloat(0.25 + abs(sin(Double(index) * 0.73)) * 0.55)
            }
        }
        let values = (0..<(waveform.count * 8 / 5)).map { index -> CGFloat in
            let bitOffset = index * 5
            let byteIndex = bitOffset / 8
            let shift = bitOffset % 8
            var value = UInt16(waveform[byteIndex]) >> UInt16(shift)
            if shift > 3, byteIndex + 1 < waveform.count {
                value |= UInt16(waveform[byteIndex + 1]) << UInt16(8 - shift)
            }
            return CGFloat(value & 0x1f) / 31
        }
        guard values.isEmpty == false else { return Array(repeating: 0.3, count: 32) }
        guard values.count > 36 else { return values }

        return (0..<36).map { index in
            let start = index * values.count / 36
            let end = max(start + 1, (index + 1) * values.count / 36)
            return values[start..<min(end, values.count)].max() ?? 0.3
        }
    }
}
