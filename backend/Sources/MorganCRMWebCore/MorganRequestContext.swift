import Hummingbird

/// Media is sent as Base64 JSON, which is about a third larger than its file.
/// The upper bound still matches the 64 MiB raw-file validation in TelegramEngine.
struct MorganRequestContext: RequestContext {
    var coreContext: CoreRequestContextStorage

    init(source: Source) {
        coreContext = .init(source: source)
    }

    var maxUploadSize: Int { 96 * 1_024 * 1_024 }
}
