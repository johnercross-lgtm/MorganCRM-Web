import Foundation

actor EventHub {
    private var subscribers: [UUID: AsyncStream<ServerEvent>.Continuation] = [:]

    func subscribe() -> (UUID, AsyncStream<ServerEvent>) {
        let id = UUID()
        let stream = AsyncStream<ServerEvent>(bufferingPolicy: .bufferingNewest(256)) { continuation in
            subscribers[id] = continuation
            continuation.onTermination = { [weak self] _ in
                Task { await self?.unsubscribe(id) }
            }
        }
        return (id, stream)
    }

    func unsubscribe(_ id: UUID) {
        subscribers.removeValue(forKey: id)?.finish()
    }

    func publish(_ event: ServerEvent) {
        for continuation in subscribers.values { continuation.yield(event) }
    }
}
