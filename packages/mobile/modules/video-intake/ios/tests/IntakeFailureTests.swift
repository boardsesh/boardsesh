import Foundation
import Photos

/// What a load says for the errors of the system. Run by `VideoIntakeTests`.
enum IntakeFailureTests {
    static func run() {
        func classify(_ domain: String, _ code: Int, under cause: NSError? = nil) -> IntakeFailure {
            let details = cause.map { [NSUnderlyingErrorKey: $0] } ?? [:]
            return IntakeFailure.classify(NSError(domain: domain, code: code, userInfo: details))
        }
        precondition(classify(NSURLErrorDomain, NSURLErrorNotConnectedToInternet) == .offline)
        precondition(classify(NSURLErrorDomain, NSURLErrorTimedOut) == .offline)
        precondition(classify(NSURLErrorDomain, NSURLErrorFileDoesNotExist) == .unreadable)
        precondition(classify(PHPhotosErrorDomain, PHPhotosError.networkAccessRequired.rawValue) == .offline)
        precondition(classify(PHPhotosErrorDomain, PHPhotosError.networkError.rawValue) == .offline)
        precondition(classify(PHPhotosErrorDomain, PHPhotosError.notEnoughSpace.rawValue) == .full)
        precondition(classify(PHPhotosErrorDomain, PHPhotosError.invalidResource.rawValue) == .unreadable)
        precondition(classify(NSCocoaErrorDomain, NSFileWriteOutOfSpaceError) == .full)
        precondition(classify(NSPOSIXErrorDomain, Int(ENOSPC)) == .full)
        precondition(classify(NSPOSIXErrorDomain, Int(ENETUNREACH)) == .offline)
        precondition(classify("CKErrorDomain", 3) == .offline)
        precondition(classify("CKErrorDomain", 25) == .unreadable)
        // The system giving up is no cancel of ours.
        precondition(classify(NSCocoaErrorDomain, NSUserCancelledError) == .unreadable)
        precondition(classify("SomethingNew", 3) == .unreadable)
        precondition(IntakeFailure.classify(nil) == .unreadable)
        let network = NSError(domain: NSURLErrorDomain, code: NSURLErrorNetworkConnectionLost)
        let wrapped = NSError(domain: "Wrapper", code: 1, userInfo: [NSUnderlyingErrorKey: network])
        precondition(classify("NSItemProviderErrorDomain", -1000, under: wrapped) == .offline)
        precondition(IntakeFailure.classify(IntakeFailure.full) == .full)
        phoneState()
    }

    /// What the error doesn't tell, the phone does: first its room, then its network.
    private static func phoneState() {
        let unknown = NSError(domain: "SomethingNew", code: 3)
        let download = NSError(domain: "CloudPhotoLibraryErrorDomain", code: 80)
        let wrapped = NSError(domain: PHPhotosErrorDomain, code: -1, userInfo: [NSUnderlyingErrorKey: download])
        let noRoom = NSError(domain: NSPOSIXErrorDomain, code: Int(ENOSPC))
        let noRoomForDownload = NSError(
            domain: download.domain, code: download.code, userInfo: [NSUnderlyingErrorKey: noRoom])
        precondition(IntakeFailure.classify(unknown, isFull: { true }, isOffline: { true }) == .full)
        precondition(IntakeFailure.classify(unknown, isOffline: { true }) == .offline)
        precondition(IntakeFailure.classify(nil, isOffline: { true }) == .offline)
        precondition(IntakeFailure.classify(wrapped) == .offline)
        precondition(IntakeFailure.classify(wrapped, isFull: { true }) == .full)
        precondition(IntakeFailure.classify(noRoomForDownload) == .full)
        let cloud = { (code: Int) in IntakeFailure.classify(NSError(domain: download.domain, code: code)) }
        precondition(cloud(81) == .offline && cloud(82) == .offline && cloud(1005) == .full)
        precondition(cloud(1006) == .unreadable)
        // An error that does tell is believed.
        precondition(IntakeFailure.classify(noRoom, isOffline: { true }) == .full)
        // The real reading, on whatever network this runs.
        _ = PhoneNetwork.isOffline()
    }
}
