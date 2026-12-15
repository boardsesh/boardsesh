import Foundation
import os

// This app owns its pairing. Never share the shipping app's widget or queue defaults.
enum SharedConstants {
    static var sharedDefaults: UserDefaults? { .standard }
    static let bleLastPeripheralUuidKey = "wall.lastPeripheral"
    static let bleWriteWithResponseBoardsKey = "wall.writeMode"
    static let bleBoardConfigKey = "wall.pairing"
}

enum SharedBoardReconnectFailure: String { case bluetoothOff, unreachable }

enum SharedBoardReconnect {
    static func record(_ failure: SharedBoardReconnectFailure?, in defaults: UserDefaults) {
        defaults.set(failure?.rawValue, forKey: "wall.failure")
    }

    static func clearFailure(in defaults: UserDefaults) {
        record(nil, in: defaults)
    }
}

struct SharedQueueItem {
    let climbUuid: String
    let frames: String
    let mirrored: Bool
}

// The driver can ask for a relight on its own queue after a stalled write.
// Only the active foreground pairing may publish a selection, never a past launch.
enum SharedQueueState {
    private static let item = OSAllocatedUnfairLock<SharedQueueItem?>(initialState: nil)

    static func currentItem(from defaults: UserDefaults) -> SharedQueueItem? {
        item.withLock { $0 }
    }

    static func publish(_ selection: SharedQueueItem?) {
        item.withLock { $0 = selection }
    }
}
