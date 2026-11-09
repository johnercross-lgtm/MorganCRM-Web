import Foundation
import Hummingbird

struct TranslateInput: Decodable, Sendable {
    let text: String
    var target: String?
}

struct TranslationDTO: Codable, Sendable {
    let text: String
    /// Language Google detected in the source, e.g. `en`.
    let detected: String
}

extension TranslationDTO: ResponseCodable {}

enum TranslationError: Error, LocalizedError {
    case empty, tooLong, unavailable

    var errorDescription: String? {
        switch self {
        case .empty: "Нечего переводить."
        case .tooLong: "Слишком длинный фрагмент для перевода."
        case .unavailable: "Сервис перевода сейчас недоступен."
        }
    }
}

/// Translates selected text. The text leaves this Mac only for Google's public
/// translate endpoint, and only when the user selects something to translate.
actor TranslationService {
    static let maximumLength = 1_500
    private var cache: [String: TranslationDTO] = [:]
    private let session: URLSession

    init(session: URLSession = .shared) { self.session = session }

    func translate(_ raw: String, target: String = "ru") async throws -> TranslationDTO {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.isEmpty == false else { throw TranslationError.empty }
        guard text.count <= Self.maximumLength else { throw TranslationError.tooLong }
        let language = target.lowercased().filter(\.isLetter).prefix(8)
        let key = "\(language)|\(text)"
        if let cached = cache[key] { return cached }

        var components = URLComponents(string: "https://translate.googleapis.com/translate_a/single")!
        components.queryItems = [
            .init(name: "client", value: "gtx"), .init(name: "sl", value: "auto"),
            .init(name: "tl", value: String(language)), .init(name: "dt", value: "t"),
            .init(name: "q", value: text),
        ]
        var request = URLRequest(url: components.url!, timeoutInterval: 12)
        request.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")
        guard let (data, response) = try? await session.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let result = Self.parse(data) else { throw TranslationError.unavailable }
        if cache.count > 300 { cache.removeAll() }
        cache[key] = result
        return result
    }

    /// `[[["перевод","original",…], …], null, "en", …]`
    static func parse(_ data: Data) -> TranslationDTO? {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [Any],
              let segments = root.first as? [Any] else { return nil }
        let text = segments.compactMap { ($0 as? [Any])?.first as? String }.joined()
        guard text.isEmpty == false else { return nil }
        return TranslationDTO(text: text, detected: (root.count > 2 ? root[2] as? String : nil) ?? "")
    }
}
