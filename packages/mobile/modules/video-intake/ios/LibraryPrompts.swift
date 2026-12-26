import Foundation
import Photos
import PhotosUI
import UIKit

/// What the phone itself shows about access. Neither appears unless the climber asked for it.
@MainActor
final class LibraryPrompts {
    private var extending: CheckedContinuation<[String], Error>?
    /// Which call the screen belongs to. An old one can still answer, and more than once.
    private var turn = 0

    func ask(readChosen: Bool) async -> (access: LibraryAccess, chosen: [PHAsset]) {
        let isFirst = LibraryAccess.now == .unasked
        let access = LibraryAccess(await PHPhotoLibrary.requestAuthorization(for: .readWrite))
        // An older selection was made for something else. Reading that one would be looking around.
        guard readChosen, isFirst, access == .limited else { return (access, []) }
        return (access, await Task.detached { LibraryVideos.chosenInThePrompt() }.value)
    }

    /// The ids that are new in the selection. Photos are among them: Apple's screen can't leave those out.
    func extend(from presenter: UIViewController) async throws -> [String] {
        guard LibraryAccess.now == .limited else { throw LibraryFailure.access }
        close()
        turn += 1
        let mine = turn
        let before = presenter.presentedViewController
        return try await withCheckedThrowingContinuation { waiting in
            extending = waiting
            PHPhotoLibrary.shared().presentLimitedLibraryPicker(from: presenter) { ids in
                Task { @MainActor in self.answer(mine, .success(ids)) }
            }
            Task { await self.watch(mine, over: presenter, before: before) }
        }
    }

    func close() {
        answer(turn, .failure(LibraryFailure.cancelled))
    }

    /// iOS stays silent when another screen closes its picker, and when it never got to show it. Counts steps and
    /// not time, which goes on while the app is in the background.
    private func watch(_ mine: Int, over presenter: UIViewController, before: UIViewController?) async {
        weak var screen: UIViewController?
        var isShown = false
        var stepsWithout = 0
        while turn == mine, extending != nil {
            try? await Task.sleep(nanoseconds: 250_000_000)
            if !isShown, let shown = presenter.presentedViewController, shown !== before {
                screen = shown
                isShown = true
            }
            // Gone means closed, and not only covered by one more screen.
            stepsWithout = screen?.presentingViewController == nil ? stepsWithout + 1 : 0
            if isShown, stepsWithout > 20 { answer(mine, .failure(LibraryFailure.cancelled)) }
            if !isShown, stepsWithout > 80 { answer(mine, .failure(LibraryFailure.unavailable)) }
        }
    }

    private func answer(_ from: Int, _ result: Result<[String], Error>) {
        guard from == turn else { return }
        let waiting = extending
        extending = nil
        waiting?.resume(with: result)
    }
}
