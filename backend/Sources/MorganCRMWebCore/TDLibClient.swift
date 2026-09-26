import CTDLib
import Foundation

/// Serializes the official TDLib JSON C interface. The receive loop applies
/// every response and update in the order delivered by TDLib.
final class TDLibClient: @unchecked Sendable {
    private let clientID: Int32
    private let receiveQueue = DispatchQueue(label: "com.morgancrm.web.tdlib.receive")
    private let sendQueue = DispatchQueue(label: "com.morgancrm.web.tdlib.send")
    private let lock = NSLock()
    private let loopFinished = DispatchSemaphore(value: 0)
    private let authorizationClosed = DispatchSemaphore(value: 0)
    private var callbacks: [Int64: ([String: Any]) -> Void] = [:]
    private var updateHandler: (([String: Any]) -> Void)?
    private var nextQueryID: Int64 = 0
    private var isRunning = false
    private var didFinishLoop = false
    private var didObserveClosedState = false

    init() {
        td_set_log_message_callback(0, nil)
        "{\"@type\":\"setLogVerbosityLevel\",\"new_verbosity_level\":0}".withCString {
            _ = td_execute($0)
        }
        clientID = td_create_client_id()
    }

    func start(updateHandler: @escaping ([String: Any]) -> Void) {
        lock.lock()
        guard isRunning == false, didFinishLoop == false else {
            lock.unlock()
            return
        }
        isRunning = true
        self.updateHandler = updateHandler
        lock.unlock()
        receiveQueue.async { [weak self] in self?.receiveLoop() }
    }

    @discardableResult
    func send(_ request: [String: Any], completion: (([String: Any]) -> Void)? = nil) -> Int64? {
        lock.lock()
        guard didFinishLoop == false else {
            lock.unlock()
            return nil
        }
        let queryID: Int64?
        if completion != nil {
            nextQueryID &+= 1
            queryID = nextQueryID
            callbacks[nextQueryID] = completion
        } else {
            queryID = nil
        }
        lock.unlock()

        var request = request
        if let queryID { request["@extra"] = queryID }
        guard JSONSerialization.isValidJSONObject(request),
              let data = try? JSONSerialization.data(withJSONObject: request),
              let json = String(data: data, encoding: .utf8) else {
            if let queryID {
                lock.lock()
                callbacks.removeValue(forKey: queryID)
                lock.unlock()
            }
            return nil
        }
        sendQueue.async { [clientID] in json.withCString { td_send(clientID, $0) } }
        return queryID
    }

    func closeAndWait() {
        lock.lock()
        let shouldClose = isRunning && !didObserveClosedState
        lock.unlock()
        if shouldClose {
            send(["@type": "close"])
            _ = authorizationClosed.wait(timeout: .now() + 5)
        }
        lock.lock()
        isRunning = false
        lock.unlock()
        _ = loopFinished.wait(timeout: .now() + 3)
    }

    private func receiveLoop() {
        while true {
            lock.lock()
            let shouldContinue = isRunning
            lock.unlock()
            guard shouldContinue else { break }
            guard let response = td_receive(0.5),
                  let data = String(cString: response).data(using: .utf8),
                  let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { continue }
            deliver(object)
        }
        lock.lock()
        didFinishLoop = true
        let pending = callbacks.values
        callbacks.removeAll()
        updateHandler = nil
        lock.unlock()
        pending.forEach { $0(["@type": "error", "code": -1, "message": "TDLib закрывается."]) }
        loopFinished.signal()
    }

    private func deliver(_ object: [String: Any]) {
        if let extra = (object["@extra"] as? NSNumber)?.int64Value {
            lock.lock()
            let callback = callbacks.removeValue(forKey: extra)
            lock.unlock()
            callback?(object)
            return
        }
        if object.string(forKey: "@type") == "updateAuthorizationState",
           object.dictionary(forKey: "authorization_state")?.string(forKey: "@type") == "authorizationStateClosed" {
            lock.lock()
            let signal = !didObserveClosedState
            didObserveClosedState = true
            lock.unlock()
            if signal { authorizationClosed.signal() }
        }
        lock.lock()
        let handler = updateHandler
        lock.unlock()
        handler?(object)
    }
}
