import ExpoModulesCore
#if DEBUG
import AVKit
#endif

public class VideoTranscodeSpikeModule: Module {
    #if DEBUG
    private let runner = VideoTranscodeRunner()
    #endif

    public func definition() -> ModuleDefinition {
        Name("VideoTranscodeSpike")
        #if DEBUG
        Constants(["available": true])
        AsyncFunction("transcodeVideo") { (sourceURI: String, preset: String, promise: Promise) in
            self.runner.transcode(sourceURI: sourceURI, preset: preset) { result in
                switch result {
                case .success(let report): promise.resolve(report)
                case .failure(let failure): promise.reject(failure.code, failure.message)
                }
            }
        }
        AsyncFunction("getProgress") { (promise: Promise) in
            self.runner.progress { promise.resolve($0) }
        }
        AsyncFunction("cancel") { (promise: Promise) in
            self.runner.cancel { promise.resolve(nil) }
        }
        AsyncFunction("cleanupOutputs") { (promise: Promise) in
            self.runner.cleanupOutputs { failure in
                if let failure { promise.reject(failure.code, failure.message) }
                else { promise.resolve(nil) }
            }
        }
        AsyncFunction("preview") { (outputURI: String, promise: Promise) in
            guard let outputURL = self.runner.validatedOutputURL(outputURI) else {
                promise.reject("E_PREVIEW", "Choose a generated video from this spike to preview.")
                return
            }
            guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
                .first(where: { $0.activationState == .foregroundActive }),
                  var controller = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController else {
                promise.reject("E_PREVIEW", "Open the app before previewing the generated video.")
                return
            }
            while let presented = controller.presentedViewController { controller = presented }
            guard controller.viewIfLoaded?.window != nil, !controller.isBeingDismissed,
                  !controller.isBeingPresented, !(controller is AVPlayerViewController) else {
                promise.reject("E_PREVIEW", "Close the current presentation before previewing a video.")
                return
            }
            let player = AVPlayerViewController()
            player.player = AVPlayer(url: outputURL)
            controller.present(player, animated: true) {
                player.player?.play()
                promise.resolve(nil)
            }
        }.runOnQueue(.main)
        OnDestroy {
            self.runner.cancel()
        }
        #else
        Constants(["available": false])
        #endif
    }
}
