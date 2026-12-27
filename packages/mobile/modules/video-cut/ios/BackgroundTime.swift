import UIKit

/// The little while that iOS lets an app go on after the climber left it.
@MainActor
final class BackgroundTime {
    private var task = UIBackgroundTaskIdentifier.invalid

    /// `onEnd` is called when iOS wants it back before `giveBack`.
    static func take(onEnd: @escaping () -> Void) -> BackgroundTime {
        let time = BackgroundTime()
        time.task = UIApplication.shared.beginBackgroundTask(withName: "video-pair") {
            onEnd()
            time.giveBack()
        }
        return time
    }

    func giveBack() {
        guard task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
    }
}
