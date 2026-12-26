import ObjectiveC
import PhotosUI
import UIKit

/// Shows the system's picker once and answers once, however it goes away.
@MainActor
final class VideoPicker: NSObject, PHPickerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
    enum Answer {
        case chosen([NSItemProvider])
        case dismissed
        /// UIKit never showed it, for instance over a screen that is just going away.
        case refused
    }

    private var answer: ((Answer) -> Void)?
    private var chosen: [NSItemProvider] = []
    private var isChosen = false
    private var isShown = false
    private weak var controller: PHPickerViewController?
    private static var goneKey: UInt8 = 0

    init(answer: @escaping (Answer) -> Void) {
        self.answer = answer
    }

    func open(from presenter: UIViewController, limit: Int) {
        // Without a photo library the picker runs in its own process and needs no permission.
        var configuration = PHPickerConfiguration()
        configuration.filter = .videos
        configuration.preferredAssetRepresentationMode = .current
        configuration.selection = .ordered
        // 0 would mean no limit.
        configuration.selectionLimit = max(1, limit)
        let picker = PHPickerViewController(configuration: configuration)
        // A sheet on every device. A popover would need an anchor on an iPad, and stop the app without one.
        picker.modalPresentationStyle = .pageSheet
        picker.delegate = self
        picker.presentationController?.delegate = self
        // Another screen can close the picker, and UIKit can refuse to show it. Neither tells a delegate, but
        // both let go of the controller.
        let gone = OnDeinit { [weak self] in
            Task { @MainActor in self?.settle() }
        }
        objc_setAssociatedObject(picker, &Self.goneKey, gone, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        controller = picker
        presenter.present(picker, animated: true) { [weak self] in self?.isShown = true }
    }

    /// Nobody waits any more.
    func close() {
        answer = nil
        controller?.dismiss(animated: false)
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        guard !isChosen else { return }
        isChosen = true
        chosen = results.map(\.itemProvider)
        // Whoever gets the answer may want to show something of its own, which needs the picker gone.
        picker.dismiss(animated: true) { self.settle() }
    }

    /// A moment after `present`, which itself says nothing. From here on, going away is a dismissal.
    func presentationController(
        _ presentationController: UIPresentationController,
        willPresentWithAdaptiveStyle style: UIModalPresentationStyle,
        transitionCoordinator: UIViewControllerTransitionCoordinator?
    ) {
        isShown = true
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        settle()
    }

    private func settle() {
        let settled = answer
        answer = nil
        if chosen.isEmpty { settled?(isShown || isChosen ? .dismissed : .refused) } else { settled?(.chosen(chosen)) }
    }
}

private final class OnDeinit {
    private let action: @Sendable () -> Void

    init(_ action: @escaping @Sendable () -> Void) {
        self.action = action
    }

    deinit { action() }
}
