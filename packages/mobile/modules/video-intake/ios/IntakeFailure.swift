import Foundation
import Photos

/// The only things a load says when it fails. A system error can hold a file name or an asset id.
enum IntakeFailure: String, Error {
    case offline, full, unreadable, cancelled, lost

    /// `cancelled` is never read out of a system error: only our own cancel is one, and a clip that the
    /// system gave up on has to stay visible as a failure.
    static func classify(_ error: Error?) -> IntakeFailure {
        if let failure = error as? IntakeFailure { return failure }
        guard let error else { return .unreadable }
        return classify(error as NSError, depth: 0) ?? .unreadable
    }

    private static func classify(_ error: NSError, depth: Int) -> IntakeFailure? {
        if let known = known(error) { return known }
        guard depth < 6 else { return nil }
        // Photos and the item provider both wrap the reason, sometimes more than once.
        for cause in error.underlyingErrors {
            if let known = classify(cause as NSError, depth: depth + 1) { return known }
        }
        return nil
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
