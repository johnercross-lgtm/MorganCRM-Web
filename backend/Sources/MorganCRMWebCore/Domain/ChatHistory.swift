import Foundation

/// The viewport decision captured before an older-page request starts.
/// Geometry after the page is inserted must not decide which reading mode
/// the user was in before the request.
enum OlderPageViewportIntent: Equatable {
    case followBottom
    case preserveMessage(Int64)
}

/// A bounded window over one chat's messages.
///
/// TDLib's own on-disk database is the source of truth for a conversation; this
/// only keeps the slice currently worth rendering. Scrolling far back trims the
/// newest end rather than growing without limit, and those pages are fetched
/// again from the local TDLib cache when the user comes back down.
struct ChatHistory: Equatable {
    /// The first visible conversation window. TDLib can answer a cold local
    /// cache with one message, so the backend bridges it with bounded network
    /// requests until this useful initial slice is available.
    static let initialPageSize = 100
    /// One older/newer request to TDLib.
    static let pageSize = 100
    /// Upper bound on message objects held for a single chat.
    static let maxWindow = 500

    /// Ascending by date, then by identifier.
    private(set) var messages: [TelegramMessage] = []
    private var knownIDs: Set<Int64> = []

    // Telegram temporary IDs that have already been finalized.
    private var finalizedTemporaryIDs: Set<Int64> = []
    private var finalizedTemporaryIDOrder: [Int64] = []

    // MARK: - Pagination cursor

    private(set) var oldestLoadedMessageID: Int64?
    private(set) var newestLoadedMessageID: Int64?
    var isLoadingOlder = false
    var isLoadingNewer = false
    /// Cleared only when TDLib answers an older-page request with nothing.
    var hasMoreOlder = true
    /// Set when the window trimmed newer messages away.
    var hasMoreNewer = false
    var didLoadInitialPage = false
    /// Captured before a page request, then consumed when that page is applied.
    var olderPageViewportIntent: OlderPageViewportIntent?
    /// Enables a manual retry after TDLib rejects a viewport-triggered page.
    var olderPageRequestFailed = false

    var isEmpty: Bool { messages.isEmpty }
    var count: Int { messages.count }

    // MARK: - Мутации

    /// Inserts an older page at the front. Only the page itself is sorted —
    /// the page may overlap live updates, so the union is sorted as one window.
    @discardableResult
    mutating func prependOlder(_ page: [TelegramMessage]) -> Bool {
        guard merge(page) else { return false }
        trimNewestIfNeeded()
        refreshCursors()
        return true
    }

    /// Appends a newer page at the back.
    mutating func appendNewer(_ page: [TelegramMessage]) {
        guard merge(page) else { return }
        trimOldestIfNeeded()
        refreshCursors()
    }

    /// Replaces the scrolling window with a small TDLib page centred on a reply
    /// target. A reply can be arbitrarily far from the current range, so a
    /// union would make the cursors describe a range that was never loaded.
    ///
    /// The target page itself becomes the new canonical window; ordinary older
    /// and newer paging can then grow it from both of its real edges.
    @discardableResult
    mutating func replaceForReplyNavigation(_ page: [TelegramMessage]) -> Bool {
        guard page.isEmpty == false else { return false }
        var byID: [Int64: TelegramMessage] = [:]
        for message in page where !finalizedTemporaryIDs.contains(message.id) {
            byID[message.id] = message
        }
        let replacement = byID.values.sorted(by: Self.isOrderedBefore)
        guard replacement != messages else { return false }

        messages = replacement
        knownIDs = Set(replacement.map(\.id))
        // A centred reply page is not evidence of either end of the chat.
        hasMoreOlder = true
        hasMoreNewer = true
        didLoadInitialPage = true
        refreshCursors()
        return true
    }

    /// Replaces an existing message or inserts a live one in order.
    /// `false` means the window already held exactly this message.
    @discardableResult
    mutating func upsert(_ message: TelegramMessage) -> Bool {
        guard !finalizedTemporaryIDs.contains(message.id) else {
            return false
        }

        if let index = messages.firstIndex(where: { $0.id == message.id }) {
            guard messages[index] != message else { return false }
            messages[index] = message
            return true
        }
        // A window that stops short of the newest edge — trimmed while the
        // reader scrolled back, or re-centred on a reply — cannot take a live
        // message at its end: the newer cursor would jump over everything in
        // between and newer paging would never ask for it. Newer paging brings
        // the message when it reaches the edge.
        if hasMoreNewer, message.id > 0,
           let newest = newestLoadedMessageID, message.id > newest {
            return false
        }
        let insertionIndex = messages.firstIndex { Self.isOrderedBefore(message, $0) } ?? messages.endIndex
        messages.insert(message, at: insertionIndex)
        knownIDs.insert(message.id)
        trimOldestIfNeeded()
        refreshCursors()
        return true
    }

    /// Swaps a temporary local message for the one Telegram assigned.
    ///
    /// A window never holds two rows with the same identifier. Telegram both
    /// answers `sendMessage` with its new message and announces the same
    /// message through `updateNewMessage`, in no guaranteed order — so by the
    /// time the placeholder is asked to become it, it may already be here.
    /// Overwriting the placeholder anyway is what put the message on screen
    /// twice: two rows, one identifier, and the later rename only ever found
    /// the first of them.
    mutating func replace(id oldID: Int64, with message: TelegramMessage) -> Bool {
        if oldID < 0 && finalizedTemporaryIDs.insert(oldID).inserted {
            finalizedTemporaryIDOrder.append(oldID)

            if finalizedTemporaryIDOrder.count > 512 {
                let expired = finalizedTemporaryIDOrder.removeFirst()
                finalizedTemporaryIDs.remove(expired)
            }
        }

        guard let index = messages.firstIndex(where: { $0.id == oldID }) else {
            return upsert(message)
        }
        knownIDs.remove(oldID)

        if let existing = messages.firstIndex(where: { $0.id == message.id }), existing != index {
            messages[existing] = message
            messages.remove(at: index)
            knownIDs.insert(message.id)
            refreshCursors()
            return true
        }

        messages[index] = message
        knownIDs.insert(message.id)
        refreshCursors()
        return true
    }

    /// `false` means nothing in the window moved: either the message is not
    /// here, or the transform left it exactly as it was.
    ///
    /// Telegram re-sends a message's interaction info for reasons that have
    /// nothing to do with what a bubble draws — a view counter ticking over on
    /// a channel post is enough. Reporting those as changes republished the
    /// whole conversation and had every bubble measured again, so an unchanged
    /// message is now reported as unchanged.
    mutating func update(id: Int64, _ transform: (inout TelegramMessage) -> Void) -> Bool {
        guard let index = messages.firstIndex(where: { $0.id == id }) else { return false }
        var updated = messages[index]
        transform(&updated)
        guard updated != messages[index] else { return false }
        messages[index] = updated
        return true
    }

    /// `false` means the window held none of them.
    @discardableResult
    mutating func remove(ids: Set<Int64>) -> Bool {
        guard ids.isEmpty == false, messages.contains(where: { ids.contains($0.id) }) else { return false }
        messages.removeAll { ids.contains($0.id) }
        ids.forEach { knownIDs.remove($0) }
        refreshCursors()
        return true
    }

    func contains(_ id: Int64) -> Bool { knownIDs.contains(id) }

    /// A temporary identifier Telegram has already replaced. Anything still
    /// carrying it is a late copy of a message this window already shows.
    func isFinalizedTemporaryID(_ id: Int64) -> Bool { finalizedTemporaryIDs.contains(id) }

    /// Makes the window exactly the run of history one page chain traversed.
    ///
    /// A chain that starts at the newest message and continues each request
    /// from the oldest message of the previous answer has walked an unbroken
    /// stretch of the conversation — that lineage, not the arithmetic of
    /// message identifiers, is what proves a range is loaded. Anything else in
    /// the window at or below the chain's newest message was never confirmed
    /// by it: a sparse local answer, a message cached before the chat was
    /// opened. Those go; newer live arrivals and this client's own
    /// placeholders stay. Returns what was dropped.
    @discardableResult
    mutating func keepOnlyTraversed(_ chainIDs: Set<Int64>, newestInChain: Int64?) -> [TelegramMessage] {
        let dropped = messages.filter { message in
            guard message.id > 0, chainIDs.contains(message.id) == false else { return false }
            guard let newestInChain else { return true }
            return message.id <= newestInChain
        }
        guard dropped.isEmpty == false else { return [] }
        let droppedIDs = Set(dropped.map(\.id))
        messages.removeAll { droppedIDs.contains($0.id) }
        droppedIDs.forEach { knownIDs.remove($0) }
        refreshCursors()
        return dropped
    }

    /// Unifies every history source by the real Telegram message identifier.
    /// Pages can overlap live updates and can arrive in reverse chronological
    /// order, so insertion at one edge is not safe until the union is sorted.
    @discardableResult
    private mutating func merge(_ page: [TelegramMessage]) -> Bool {
        guard page.isEmpty == false else { return false }
        var byID = Dictionary(uniqueKeysWithValues: messages.map { ($0.id, $0) })
        for message in page where !finalizedTemporaryIDs.contains(message.id) {
            byID[message.id] = message
        }
        let merged = byID.values.sorted(by: Self.isOrderedBefore)
        let changed = merged != messages
        messages = merged
        knownIDs = Set(merged.map(\.id))
        return changed
    }

    // MARK: - Окно

    private mutating func trimNewestIfNeeded() {
        let overflow = messages.count - Self.maxWindow
        guard overflow > 0 else { return }
        let dropped = messages.suffix(overflow)
        messages.removeLast(overflow)
        dropped.forEach { knownIDs.remove($0.id) }
        // Those pages live in TDLib's cache and come back on the way down.
        hasMoreNewer = true
    }

    private mutating func trimOldestIfNeeded() {
        let overflow = messages.count - Self.maxWindow
        guard overflow > 0 else { return }
        let dropped = messages.prefix(overflow)
        messages.removeFirst(overflow)
        dropped.forEach { knownIDs.remove($0.id) }
        hasMoreOlder = true
    }

    private mutating func refreshCursors() {
        // Locally created messages carry negative placeholder identifiers and
        // must never become a pagination cursor.
        oldestLoadedMessageID = messages.first { $0.id > 0 }?.id
        newestLoadedMessageID = messages.last { $0.id > 0 }?.id
    }

    // MARK: - Порядок

    static func isOrderedBefore(_ lhs: TelegramMessage, _ rhs: TelegramMessage) -> Bool {
        if lhs.date == rhs.date { return lhs.id < rhs.id }
        return lhs.date < rhs.date
    }

    private static func sorted(_ messages: [TelegramMessage]) -> [TelegramMessage] {
        messages.sorted(by: isOrderedBefore)
    }
}
