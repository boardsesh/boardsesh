import Foundation

/**
 * The background `URLSession` that sends the parts. The system does the sending in a process of its own, so it goes on
 * with the app suspended, or closed by the system. When everything it has is done it starts the app in the background
 * and tells about it here. A climber who swipes the app away stops it: iOS then cancels every request and doesn't start
 * the app again. They go out again at the next start.
 */
final class UploadSession: NSObject, PartTransport, URLSessionDataDelegate {
    private let queue: DispatchQueue
    private let identifier: String
    private var tasks: [Int: URLSessionTask] = [:]
    /// Set right after both are made. Everything here runs on `queue`.
    weak var uploads: PartUploads?
    var onEventsDone: () -> Void = {}

    init(identifier: String, queue: DispatchQueue) {
        self.identifier = identifier
        self.queue = queue
    }

    /// Made at the first use, so a phone that posts nothing has no session.
    private lazy var session: URLSession = {
        let configuration = URLSessionConfiguration.background(withIdentifier: identifier)
        configuration.isDiscretionary = false
        #if os(iOS)
        configuration.sessionSendsLaunchEvents = true
        #endif
        // As long as the links work. The system tries again by itself until then when the connection breaks.
        configuration.timeoutIntervalForResource = 24 * 60 * 60
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        let calls = OperationQueue()
        calls.underlyingQueue = queue
        calls.maxConcurrentOperationCount = 1
        return URLSession(configuration: configuration, delegate: self, delegateQueue: calls)
    }()

    /// Connects to what the system still has.
    func connect() { _ = session }

    static func put(_ request: PartRequest) -> URLRequest {
        var put = URLRequest(url: request.url)
        put.httpMethod = "PUT"
        put.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        // "Wi-Fi only" is about what it costs: not over somebody's hotspot either, and not in Low Data Mode.
        let isAny = request.network == .any
        put.allowsCellularAccess = isAny
        put.allowsExpensiveNetworkAccess = isAny
        put.allowsConstrainedNetworkAccess = isAny
        return put
    }

    func start(_ request: PartRequest) -> Int {
        let task = session.uploadTask(with: Self.put(request), fromFile: request.file)
        task.taskDescription = request.label.text
        task.earliestBeginDate = request.startsAt
        tasks[task.taskIdentifier] = task
        task.resume()
        return task.taskIdentifier
    }

    func cancel(_ task: Int) {
        if let known = tasks.removeValue(forKey: task) { return known.cancel() }
        // From an earlier run of the app.
        session.getAllTasks { all in all.first { $0.taskIdentifier == task }?.cancel() }
    }

    func live(_ answer: @escaping ([Int: PartLabel]) -> Void) {
        session.getAllTasks { all in
            let labels = all.filter { $0.state != .completed }.compactMap { task in
                PartLabel(text: task.taskDescription).map { (task.taskIdentifier, $0) }
            }
            answer(Dictionary(labels, uniquingKeysWith: { first, _ in first }))
        }
    }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64,
        totalBytesExpectedToSend: Int64
    ) {
        guard let label = PartLabel(text: task.taskDescription) else { return }
        uploads?.sent(label, task: task.taskIdentifier, bytes: totalBytesSent)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        tasks[task.taskIdentifier] = nil
        guard let label = PartLabel(text: task.taskDescription) else { return }
        uploads?.ended(label, task: task.taskIdentifier, answer: Self.answer(task.response, error))
    }

    #if os(iOS)
    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) { onEventsDone() }
    #endif

    static func answer(_ response: URLResponse?, _ error: Error?) -> PartAnswer {
        if let error {
            let code = (error as? URLError)?.code
            // Only the code: the error's own text has the link in it.
            return code == .cancelled ? .stopped : .broken("network\((error as NSError).code)")
        }
        guard let response = response as? HTTPURLResponse else { return .broken("no-answer") }
        return .status(response.statusCode, tag: response.value(forHTTPHeaderField: "ETag"))
    }
}
