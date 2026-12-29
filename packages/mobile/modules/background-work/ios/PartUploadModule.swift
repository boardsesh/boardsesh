import ExpoModulesCore
import Foundation
import Network
import UIKit

private let uploadEvent = "onUpload"

/// The app's one uploader. It outlives the module: the system can start the app for it with no JavaScript there.
final class PartUploader {
    static let shared = PartUploader()

    private let queue = DispatchQueue(label: "com.boardsesh.part-uploads", qos: .utility)
    private let session: UploadSession
    private let uploads: PartUploads
    private let sessionId = "\(Bundle.main.bundleIdentifier ?? "com.boardsesh.app").video-parts"
    /// On `queue`: what the system wants called once its news was handled.
    private var systemWaits: [() -> Void] = []
    private var isBusy = false
    private var areEventsDone = false
    /// Only on a phone with an upload.
    private var path: NWPathMonitor?
    /// On the main queue.
    private var awake = UIBackgroundTaskIdentifier.invalid
    var tell: (String) -> Void = { _ in }

    private init() {
        let home = FileManager.default
        let support = home.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let documents = home.urls(for: .documentDirectory, in: .userDomainMask)[0]
        session = UploadSession(identifier: sessionId, queue: queue)
        uploads = PartUploads(
            queue: queue, files: UploadFiles(root: support.appendingPathComponent("video-upload"), documents: documents),
            transport: session
        )
        session.uploads = uploads
        session.onEventsDone = { [weak self] in
            self?.uploads.systemToldAll {
                self?.areEventsDone = true
                self?.answerSystem()
            }
        }
        uploads.onChange = { [weak self] postId in self?.tell(postId) }
        uploads.onBusy = { [weak self] isBusy in self?.stayAwake(isBusy) }
    }

    func sync<Value>(_ body: (PartUploads) throws -> Value) rethrows -> Value { try queue.sync { try body(uploads) } }
    func run(_ body: @escaping (PartUploads) -> Void) { queue.async { body(self.uploads) } }

    /// On `queue`. Tells at once how the network is now, and at every change.
    func watchPath() {
        guard path == nil, !uploads.postIds.isEmpty else { return }
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            self?.uploads.isPathCostly = path.isExpensive || path.isConstrained
        }
        monitor.start(queue: queue)
        path = monitor
    }

    /// False for another library's session.
    func takeEvents(_ identifier: String, _ done: @escaping () -> Void) -> Bool {
        guard identifier == sessionId else { return false }
        queue.async {
            self.systemWaits.append(done)
            self.uploads.isSystemTelling = true
            self.session.connect()
        }
        return true
    }

    /// Cutting the parts goes on for a moment when the climber leaves right after they posted.
    private func stayAwake(_ isBusy: Bool) {
        self.isBusy = isBusy
        DispatchQueue.main.async {
            if !isBusy {
                self.letSleep()
            } else if self.awake == .invalid {
                self.awake = UIApplication.shared.beginBackgroundTask(withName: "video-parts") { self.letSleep() }
            }
        }
        answerSystem()
    }

    @MainActor
    private func letSleep() {
        guard awake != .invalid else { return }
        UIApplication.shared.endBackgroundTask(awake)
        awake = .invalid
    }

    private func answerSystem() {
        guard areEventsDone, !isBusy else { return }
        areEventsDone = false
        let waits = systemWaits
        systemWaits = []
        DispatchQueue.main.async { waits.forEach { $0() } }
    }
}

public final class PartUploadAppDelegate: ExpoAppDelegateSubscriber {
    public func application(
        _ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        PartUploader.shared.run {
            $0.wake()
            PartUploader.shared.watchPath()
        }
        return true
    }

    public func applicationDidBecomeActive(_ application: UIApplication) {
        PartUploader.shared.run {
            $0.climberIsBack()
            PartUploader.shared.watchPath()
        }
    }

    public func application(
        _ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
        completionHandler: @escaping () -> Void
    ) {
        // Every subscriber has to call it, or the system never hears from the app.
        if !PartUploader.shared.takeEvents(identifier, completionHandler) { completionHandler() }
    }
}

struct UploadPartRecord: Record {
    @Field var number: Int = 0
    @Field var url: String = ""
    @Field var isLost: Bool = false
}

/// `UploadRequest` in `src/part-upload.ts`. The words for Android's notification are left out: iOS shows nothing.
struct UploadRequestRecord: Record {
    @Field var postId: String = ""
    @Field var owner: String = ""
    @Field var file: String = ""
    @Field var bytes: Double = 0
    @Field var partSize: Double = 0
    @Field var parts: [UploadPartRecord] = []
    @Field var network: String = "unmetered"
    @Field var expiresAt: Double = 0
    @Field var retryAfter: [Double] = []
}

internal final class UploadNotTaken: Exception, @unchecked Sendable {
    override var reason: String { "The upload was not taken" }
}

/// Sends the parts of a video without JavaScript (`src/part-upload.ts`).
public final class PartUploadModule: Module {
    public func definition() -> ModuleDefinition {
        Name("BoardseshPartUpload")

        Events(uploadEvent)

        OnCreate {
            let send: (String) -> Void = { [weak self] postId in self?.sendEvent(uploadEvent, ["postId": postId]) }
            PartUploader.shared.run { _ in PartUploader.shared.tell = send }
        }

        AsyncFunction("handOver") { (request: UploadRequestRecord) in
            guard request.bytes >= 1, request.partSize >= 1, request.parts.allSatisfy({ $0.url.hasPrefix("https://") })
            else { throw UploadNotTaken() }
            let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            do {
                let file = try UploadFiles(root: documents, documents: documents).relativePath(request.file)
                let handover = UploadHandover(
                    postId: request.postId, owner: request.owner, file: file, bytes: Int64(request.bytes),
                    partSize: Int64(request.partSize),
                    parts: request.parts.map { .init(number: $0.number, url: $0.url, isLost: $0.isLost) },
                    network: UploadLedger.Network(rawValue: request.network) ?? .unmetered,
                    expiresAt: request.expiresAt, retryAfter: request.retryAfter
                )
                try PartUploader.shared.sync {
                    try $0.handOver(handover)
                    PartUploader.shared.watchPath()
                }
            } catch {
                // Not the error itself: it names a path with the account in it.
                throw UploadNotTaken()
            }
        }

        Function("read") { (postId: String, owner: String) -> [String: Any]? in
            PartUploader.shared.sync { $0.read(postId, owner: owner) }.map { found in
                var state: [String: Any] = [
                    "landed": found.ledger.landed,
                    "inTheAir": Double(found.inTheAir),
                    "network": found.ledger.network.rawValue,
                    "failedTries": found.ledger.failedTries,
                    "goesOnAlone": found.goesOnAlone,
                ]
                state["trouble"] = found.ledger.trouble?.rawValue
                state["waitsFor"] = found.waitsFor?.rawValue
                return state
            }
        }

        Function("posts") { () -> [String] in PartUploader.shared.sync { $0.postIds } }

        Function("cancel") { (postId: String) in PartUploader.shared.sync { $0.cancel(postId) } }

        Function("clear") { (keepOwner: String?) in PartUploader.shared.sync { $0.clear(keepOwner: keepOwner) } }
    }
}
