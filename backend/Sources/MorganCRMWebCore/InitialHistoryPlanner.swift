import Foundation

enum InitialHistoryPlan: Equatable {
    case requestNext(cursor: Int64)
    case finished(reachedEnd: Bool)
}

enum InitialHistoryPlanner {
    static let maximumNetworkRequests = 12

    static func next(
        loaded: Int,
        pageWasEmpty: Bool,
        requestedCursor: Int64,
        nextCursor: Int64?,
        requestsMade: Int
    ) -> InitialHistoryPlan {
        if loaded >= ChatHistory.initialPageSize {
            return .finished(reachedEnd: false)
        }
        if pageWasEmpty {
            return .finished(reachedEnd: true)
        }
        guard let nextCursor, nextCursor != requestedCursor,
              requestsMade < maximumNetworkRequests else {
            return .finished(reachedEnd: false)
        }
        return .requestNext(cursor: nextCursor)
    }
}

enum HistoryPaginationPlanner {
    static func hasMore(pageWasEmpty: Bool, cursorMoved: Bool) -> Bool {
        pageWasEmpty == false && cursorMoved
    }
}
