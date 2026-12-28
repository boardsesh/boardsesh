import BackgroundTasks
import ExpoModulesCore
import Foundation
import UIKit

private let expiredEvent = "onExpired"
/// How long the system has to hand a task over after it took the request. A later handover is completed at once.
private let handoverTimeout: TimeInterval = 2
/// True in the Info.plist when the app has the Background GPU Access entitlement (plugins/with-background-work.js).
/// Without it the app never asks for the GPU: a request for it would fail, and the cut has to wait for the app.
private let gpuInfoKey = "BoardseshBackgroundGpu"

/**
 * Keeps the app running in the background for work the climber started, with iOS 26's continued processing task.
 * The system shows a card with our title, subtitle and progress, where the climber can stop it. Nothing before
 * iOS 26: every function then says no.
 *
 * Each task has an identifier of its own under the wildcard in `BGTaskSchedulerPermittedIdentifiers`. It is
 * registered right before it is submitted, as Apple's guide to long-running tasks does, and never twice: the system
 * kills an app that registers an identifier a second time.
 *
 * `begin` answers the task's number once the system has handed the task over, and 0 when it was refused or not
 * handed over within two seconds. `onExpired` carries the number, so JS can tell an old task from the current one.
 */
public final class BackgroundWorkModule: Module {
    private let lock = NSLock()
    /// Guarded by `lock`. The system calls back on queues of its own.
    private var ledger = WorkLedger<BGTask>()
    /// Guarded by `lock`. Who waits for each task's handover.
    private var waiters: [Int: [Promise]] = [:]
    private let gpuAllowed = Bundle.main.object(forInfoDictionaryKey: gpuInfoKey) as? Bool == true

    public func definition() -> ModuleDefinition {
        Name("BoardseshBackgroundWork")

        Events(expiredEvent)

        Function("isAvailable") { () -> Bool in
            if #available(iOS 26.0, *) { return true }
            return false
        }

        Function("canUseGpu") { () -> Bool in
            self.gpuAllowed && self.locked { self.ledger.usesGpu }
        }

        Function("isRunning") { () -> Bool in
            self.locked { self.ledger.isRunning }
        }

        // On the main queue, to see whether the app is in front: a request has to come from there.
        AsyncFunction("begin") { (title: String, subtitle: String, promise: Promise) in
            MainActor.assumeIsolated {
                guard #available(iOS 26.0, *) else { return promise.resolve(0) }
                self.begin(title: title, subtitle: subtitle, promise: promise)
            }
        }
        .runOnQueue(.main)

        Function("update") { (fraction: Double, title: String?, subtitle: String?) in
            self.perform(self.locked { self.ledger.update(fraction: fraction, title: title, subtitle: subtitle) })
        }

        Function("end") { (succeeded: Bool) in
            self.perform(self.locked { self.ledger.end(succeeded: succeeded) })
        }

        OnDestroy {
            self.perform(self.locked { self.ledger.end(succeeded: false) })
        }
    }

    @available(iOS 26.0, *)
    @MainActor
    private func begin(title: String, subtitle: String, promise: Promise) {
        guard UIApplication.shared.applicationState != .background else { return promise.resolve(0) }
        // The promise joins the waiters in the same breath as the ledger moves, so no answer can slip between.
        let (step, effects) = locked { () -> (WorkLedger<BGTask>.Begin, [WorkLedger<BGTask>.Effect]) in
            let begun = ledger.begin(title: title, subtitle: subtitle)
            switch begun.0 {
            case .submit(let id), .wait(let id): waiters[id, default: []].append(promise)
            case .running: break
            }
            return begun
        }
        perform(effects)
        switch step {
        case .running(let id):
            promise.resolve(id)
        case .wait:
            break
        case .submit(let id):
            // A device without background GPU, or a build without the entitlement, still gets network and CPU.
            let withGpu = gpuAllowed && BGTaskScheduler.supportedResources.contains(.gpu)
            let tries = withGpu ? [true, false] : [false]
            guard let gpu = tries.first(where: { submit(id: id, title: title, subtitle: subtitle, gpu: $0) }) else {
                return perform(locked { ledger.refused(id: id) })
            }
            locked { ledger.accepted(id: id, gpu: gpu) }
            DispatchQueue.main.asyncAfter(deadline: .now() + handoverTimeout) { [weak self] in
                guard let self else { return }
                self.perform(self.locked { self.ledger.timedOut(id: id) })
            }
        }
    }

    @available(iOS 26.0, *)
    private func submit(id: Int, title: String, subtitle: String, gpu: Bool) -> Bool {
        let base = Bundle.main.bundleIdentifier ?? "com.boardsesh.app"
        let identifier = "\(base).posting.\(UUID().uuidString)"
        let registered = BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: nil) { [weak self] task in
            // First, or the system marks the task as failed instead of warning us. An expiry that comes before the
            // ledger hears of the handover is kept there, and `launched` then completes the task.
            task.expirationHandler = { [weak self] in
                guard let self else { return }
                self.perform(self.locked { self.ledger.expired(id: id) })
            }
            guard let self else { return task.setTaskCompleted(success: false) }
            self.perform(self.locked { self.ledger.launched(id: id, task: task) })
        }
        // False when the identifier is not under `BGTaskSchedulerPermittedIdentifiers`.
        guard registered else { return false }
        let request = BGContinuedProcessingTaskRequest(identifier: identifier, title: title, subtitle: subtitle)
        // Started now or not at all. Queued, it could start later with the app in the background, which helps nobody.
        request.strategy = .fail
        if gpu { request.requiredResources = .gpu }
        do {
            try BGTaskScheduler.shared.submit(request)
            return true
        } catch {
            return false
        }
    }

    /// Outside the lock: an expiration handler takes it too, and may run while the system completes a task.
    private func perform(_ effects: [WorkLedger<BGTask>.Effect]) {
        for effect in effects {
            switch effect {
            case .retitle(let task, let title, let subtitle):
                if #available(iOS 26.0, *) {
                    (task as? BGContinuedProcessingTask)?.updateTitle(title, subtitle: subtitle)
                }
            case .progress(let task, let units):
                if #available(iOS 26.0, *), let continued = task as? BGContinuedProcessingTask {
                    continued.progress.totalUnitCount = WorkProgress.total
                    continued.progress.completedUnitCount = units
                }
            case .complete(let task, let succeeded):
                task.setTaskCompleted(success: succeeded)
            case .answer(let id, let begun):
                let promises = locked { waiters.removeValue(forKey: id) ?? [] }
                promises.forEach { $0.resolve(begun ? id : 0) }
            case .tellExpired(let id):
                sendEvent(expiredEvent, ["id": id])
            }
        }
    }

    private func locked<Value>(_ body: () -> Value) -> Value {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }
}
