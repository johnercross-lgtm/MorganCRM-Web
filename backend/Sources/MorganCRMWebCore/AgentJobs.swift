import Foundation

/// Long file operations (merging projects) run as jobs the page can watch: what
/// stage it is in, which file is being moved, how far along, how long it has
/// taken. The page polls; nothing is pushed, so a closed tab loses nothing.
public final class AgentJobCenter: @unchecked Sendable {
    public struct Handle: Sendable {
        /// stage, message, current item, done units, total units
        let update: @Sendable (String, String, String?, Int, Int) -> Void
        let isCancelled: @Sendable () -> Bool
    }

    private final class Job: @unchecked Sendable {
        let id = UUID().uuidString
        let kind: String
        let title: String
        let startedAt = Date()
        private let lock = NSLock()
        private var stage = "scanning"
        private var status = "running"
        private var message = "Подготовка…"
        private var current: String?
        private var done = 0
        private var total = 0
        private var cancel = false
        private var finishedAt: Date?
        private var merge: AgentMergeDTO?
        private var error: String?
        /// Bumped on every change so the page can tell "slow" from "stuck".
        private var heartbeat = Date()

        init(kind: String, title: String) { self.kind = kind; self.title = title }

        func update(stage: String, message: String, current: String?, done: Int, total: Int) {
            lock.lock(); defer { lock.unlock() }
            self.stage = stage; self.message = message; self.current = current; self.done = done; self.total = total
            heartbeat = Date()
        }
        func requestCancel() { lock.lock(); cancel = true; lock.unlock() }
        var cancelled: Bool { lock.lock(); defer { lock.unlock() }; return cancel }
        func finish(merge: AgentMergeDTO) {
            lock.lock(); defer { lock.unlock() }
            status = "succeeded"; stage = "done"; self.merge = merge; finishedAt = Date(); heartbeat = Date()
            message = "Готово"; current = nil; done = max(done, total)
        }
        func fail(_ text: String, cancelled: Bool) {
            lock.lock(); defer { lock.unlock() }
            status = cancelled ? "cancelled" : "failed"; stage = status; error = text; finishedAt = Date(); heartbeat = Date(); current = nil
        }
        var isFinished: Bool { lock.lock(); defer { lock.unlock() }; return finishedAt != nil }
        var finished: Date? { lock.lock(); defer { lock.unlock() }; return finishedAt }
        func snapshot() -> AgentJobDTO {
            lock.lock(); defer { lock.unlock() }
            let end = finishedAt ?? Date()
            return AgentJobDTO(
                id: id, kind: kind, title: title, status: status, stage: stage, message: message, current: current,
                done: done, total: total, elapsedSeconds: end.timeIntervalSince(startedAt),
                idleSeconds: finishedAt == nil ? Date().timeIntervalSince(heartbeat) : 0,
                merge: merge, error: error, cancelRequested: cancel
            )
        }
    }

    private let lock = NSLock()
    private var jobs: [String: Job] = [:]

    public init() {}

    private func prune() {
        let cutoff = Date().addingTimeInterval(-600)
        for (id, job) in jobs where (job.finished ?? .distantFuture) < cutoff { jobs[id] = nil }
    }

    /// Starts the work on its own task and returns at once.
    func startMerge(title: String, work: @escaping @Sendable (Handle) async throws -> AgentMergeDTO) -> AgentJobDTO {
        let job = Job(kind: "merge", title: title)
        lock.lock(); prune(); jobs[job.id] = job; lock.unlock()
        let handle = Handle(
            update: { stage, message, current, done, total in job.update(stage: stage, message: message, current: current, done: done, total: total) },
            isCancelled: { job.cancelled }
        )
        Task.detached(priority: .userInitiated) {
            do { job.finish(merge: try await work(handle)) }
            catch is AgentWorkspace.Cancelled { job.fail("Остановлено. Уже перенесённое осталось на новом месте, остальное лежит как было.", cancelled: true) }
            catch { job.fail(error.localizedDescription, cancelled: false) }
        }
        return job.snapshot()
    }

    func snapshot(id: String) -> AgentJobDTO? {
        lock.lock(); defer { lock.unlock() }
        return jobs[id]?.snapshot()
    }

    func cancel(id: String) -> AgentJobDTO? {
        lock.lock(); let job = jobs[id]; lock.unlock()
        job?.requestCancel()
        return job?.snapshot()
    }
}

public struct AgentJobDTO: Codable, Sendable {
    let id: String
    let kind: String
    let title: String
    /// running · succeeded · failed · cancelled
    let status: String
    /// scanning · moving · finishing · done
    let stage: String
    let message: String
    let current: String?
    let done: Int
    let total: Int
    let elapsedSeconds: Double
    /// Seconds since anything changed; the page says "still working" when this grows.
    let idleSeconds: Double
    let merge: AgentMergeDTO?
    let error: String?
    let cancelRequested: Bool
}
