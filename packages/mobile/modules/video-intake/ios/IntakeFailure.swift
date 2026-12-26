import Foundation
import Network
import Photos

/// The only things a load says when it fails. A system error can hold a file name or an asset id.
enum IntakeFailure: String, Error {
    case offline, full, unreadable, cancelled, lost

    /// `cancelled` is never read out of a system error: only our own cancel is one, and a clip that the
    /// system gave up on has to stay visible as a failure. An error that doesn't tell leaves the state of the
    /// phone as the likely reason.
    static func classify(
        _ error: Error?, isFull: () -> Bool = { false }, isOffline: () -> Bool = { false }
    ) -> IntakeFailure {
        if let failure = error as? IntakeFailure { return failure }
        let causes = causes(of: error)
        if let known = causes.lazy.compactMap(known).first { return known }
        if isFull() { return .full }
        if isOffline() { return .offline }
        return causes.contains(where: isFailedDownload) ? .offline : .unreadable
    }

    static func causes(of error: Error?) -> [NSError] {
        error.map { causes(of: $0 as NSError, depth: 0) } ?? []
    }

    /// Photos and the item provider both wrap the reason, sometimes more than once. The outermost comes first.
    private static func causes(of error: NSError, depth: Int) -> [NSError] {
        guard depth < 6 else { return [error] }
        return [error] + error.underlyingErrors.flatMap { causes(of: $0 as NSError, depth: depth + 1) }
    }

    private static let cloudPhotos = "CloudPhotoLibraryErrorDomain"

    /// iCloud Photos could not fetch the video and doesn't say why. Often a lost connection, so this is asked last.
    private static func isFailedDownload(_ error: NSError) -> Bool {
        error.domain == cloudPhotos && error.code == 80
    }

    private static func known(_ error: NSError) -> IntakeFailure? {
        switch error.domain {
        case NSURLErrorDomain:
            return offlineURLCodes.contains(error.code) ? .offline : nil
        case PHPhotosErrorDomain:
            switch error.code {
            case PHPhotosError.networkAccessRequired.rawValue, PHPhotosError.networkError.rawValue: return .offline
            case PHPhotosError.notEnoughSpace.rawValue: return .full
            default: return nil
            }
        case "CKErrorDomain":
            // CKErrorNetworkUnavailable and CKErrorNetworkFailure, without linking CloudKit for two numbers.
            return error.code == 3 || error.code == 4 ? .offline : nil
        case cloudPhotos:
            // Undocumented, seen in reports of other apps: 1005 refuses to start on a nearly full disk, 81 and 82
            // are CloudKit's network errors.
            switch error.code {
            case 1005: return .full
            case 81, 82: return .offline
            default: return nil
            }
        case NSCocoaErrorDomain:
            switch error.code {
            case NSFileWriteOutOfSpaceError: return .full
            case NSUbiquitousFileUbiquityServerNotAvailable: return .offline
            default: return nil
            }
        case NSPOSIXErrorDomain:
            switch Int32(truncatingIfNeeded: error.code) {
            case ENOSPC, EDQUOT: return .full
            case ENETDOWN, ENETUNREACH, ENETRESET, ECONNABORTED, ECONNRESET, ENOTCONN, ETIMEDOUT, ECONNREFUSED,
                 EHOSTDOWN, EHOSTUNREACH:
                return .offline
            default: return nil
            }
        default:
            return nil
        }
    }

    private static let offlineURLCodes: Set<Int> = [
        NSURLErrorNotConnectedToInternet, NSURLErrorNetworkConnectionLost, NSURLErrorTimedOut,
        NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost, NSURLErrorDNSLookupFailed,
        NSURLErrorInternationalRoamingOff, NSURLErrorCallIsActive, NSURLErrorDataNotAllowed,
        NSURLErrorSecureConnectionFailed, NSURLErrorCannotLoadFromNetwork,
    ]
}

enum PhoneNetwork {
    /// Only when the phone says so. Waits for its first answer, so not for the main thread.
    static func isOffline() -> Bool {
        let monitor = NWPathMonitor()
        let answered = DispatchSemaphore(value: 0)
        monitor.pathUpdateHandler = { _ in answered.signal() }
        monitor.start(queue: DispatchQueue(label: "com.boardsesh.video-intake.network"))
        defer { monitor.cancel() }
        guard answered.wait(timeout: .now() + 1) == .success else { return false }
        return monitor.currentPath.status == .unsatisfied
    }
}
