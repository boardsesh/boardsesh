import Foundation

/// Stable bridge codes distinguish a confirmed drop from silence at each
/// CoreBluetooth step. Do not infer a radio error from a missing callback.
enum BoardBleSetupFailure: String, LocalizedError {
    case disconnected = "BLE_SETUP_DISCONNECTED"
    case waitingForLink = "BLE_LINK_TIMEOUT"
    case waitingForServices = "BLE_SERVICES_TIMEOUT"
    case waitingForCharacteristic = "BLE_CHARACTERISTIC_TIMEOUT"

    var errorDescription: String? {
        switch self {
        case .disconnected:
            return "Bluetooth connection failed during setup"
        default:
            return BoardBleError.connectTimedOut.errorDescription
        }
    }
}

/// Owned by one pending connection on the manager's serial BLE queue.
/// Start the shorter clock at the actual connect call, never during scanning,
/// picker selection or a previous cancellation. The overall clock never resets.
final class BoardBleConnectionDeadline {
    static let firstLinkTimeout: TimeInterval = 4

    private var waitingFor: BoardBleSetupFailure = .waitingForLink
    private var linkTimer: BleOneShotTimer?
    private var overallTimer: BleOneShotTimer?

    init(
        scheduler: BleTimerScheduling,
        overallTimeout: TimeInterval,
        retryAvailable: Bool,
        expire: @escaping (Error) -> Void
    ) {
        overallTimer = scheduler.scheduleOneShot(after: overallTimeout, label: "connectTimeout") { [weak self] in
            guard let self, self.overallTimer != nil else { return }
            self.cancel()
            if retryAvailable {
                expire(self.waitingFor)
            } else {
                expire(BoardBleError.connectTimedOut)
            }
        }

        // Only the foreground caller that can retry opts in. Legacy callers,
        // retries, widget reconnects and write recovery retain the full window.
        guard retryAvailable else { return }
        linkTimer = scheduler.scheduleOneShot(after: Self.firstLinkTimeout, label: "firstLinkTimeout") { [weak self] in
            guard let self, self.linkTimer != nil else { return }
            self.cancel()
            expire(BoardBleSetupFailure.waitingForLink)
        }
    }

    func didConnect() {
        linkTimer?.cancel()
        linkTimer = nil
        waitingFor = .waitingForServices
    }

    func didFindService() {
        waitingFor = .waitingForCharacteristic
    }

    func cancel() {
        linkTimer?.cancel()
        linkTimer = nil
        overallTimer?.cancel()
        overallTimer = nil
    }
}
