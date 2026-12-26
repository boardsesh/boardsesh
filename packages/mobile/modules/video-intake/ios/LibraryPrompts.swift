import Foundation
import Photos
import PhotosUI
import UIKit

/// What the phone itself shows about access. Neither appears unless the climber asked for it.
@MainActor
final class LibraryPrompts {
    private var extending: CheckedContinuation<[String], Error>?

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
        // Nothing says so when an earlier one went away without an answer.
        answer(.failure(LibraryFailure.cancelled))
        return try await withCheckedThrowingContinuation { waiting in
            extending = waiting
            // Has been seen to answer more than once.
            PHPhotoLibrary.shared().presentLimitedLibraryPicker(from: presenter) { ids in
                Task { @MainActor in self.answer(.success(ids)) }
            }
        }
    }

    func close() {
        answer(.failure(LibraryFailure.cancelled))
    }

    private func answer(_ result: Result<[String], Error>) {
        let waiting = extending
        extending = nil
        waiting?.resume(with: result)
    }
}
