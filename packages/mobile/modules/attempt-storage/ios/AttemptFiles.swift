import CryptoKit
import Foundation

enum AttemptFailure: String, Error {
    case unavailable = "ERR_UNAVAILABLE"
    case permission = "ERR_PERMISSION"
    case full = "ERR_NO_SPACE"
    case pending = "ERR_PENDING"
    case transfer = "ERR_TRANSFER"

    static func classify(_ error: Error) -> AttemptFailure {
        if let failure = error as? AttemptFailure { return failure }
        let failure = error as NSError
        if failure.domain == NSCocoaErrorDomain {
            switch failure.code {
            case NSFileWriteOutOfSpaceError, NSUbiquitousFileNotUploadedDueToQuotaError: return .full
            case NSFileReadNoPermissionError, NSFileWriteNoPermissionError: return .permission
            case NSUbiquitousFileUnavailableError, NSUbiquitousFileUbiquityServerNotAvailable: return .unavailable
            default: break
            }
        }
        if failure.domain == NSPOSIXErrorDomain && failure.code == ENOSPC { return .full }
        return .transfer
    }
}

struct AttemptFiles {
    let owner: String
    let directory: URL
    let identity: URL

    init(owner: String, documents: URL? = nil) throws {
        guard owner.utf8.count == 64,
              owner.allSatisfy({ $0.isASCII && $0.isHexDigit && !$0.isUppercase }),
              Bundle.main.object(forInfoDictionaryKey: "UIFileSharingEnabled") as? Bool != true
        else { throw AttemptFailure.permission }
        self.owner = owner
        let documentsURL = try documents ?? FileManager.default.url(
            for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true
        )
        let root = documentsURL.appendingPathComponent("attempt-archive", isDirectory: true)
        directory = root.appendingPathComponent(owner, isDirectory: true)
        identity = root.appendingPathComponent(".icloud-\(owner)")
        for var folder in [root, directory] {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            guard try folder.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true
            else { throw AttemptFailure.permission }
            // Apply to the whole subtree, including SQLite's side files. Reinstate on every open.
            var properties = URLResourceValues()
            properties.isExcludedFromBackup = true
            try folder.setResourceValues(properties)
            #if os(iOS)
            try FileManager.default.setAttributes(
                [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: folder.path
            )
            #endif
        }
    }

    func local(_ uri: String) throws -> URL {
        guard let url = URL(string: uri), url.isFileURL, (url.host ?? "").isEmpty,
              url.query == nil, url.fragment == nil
        else { throw AttemptFailure.permission }
        let path = url.standardizedFileURL.resolvingSymlinksInPath()
        guard path.path.hasPrefix(directory.resolvingSymlinksInPath().path + "/")
        else { throw AttemptFailure.permission }
        return path
    }

    static func accepts(_ name: String) -> Bool {
        let parts = name.split(separator: ".", omittingEmptySubsequences: false)
        guard let id = parts.first, UUID(uuidString: String(id)) != nil else { return false }
        if parts.count == 2 { return parts[1] == "mp4" }
        return parts.count == 3 && (1...16).contains(parts[1].count)
            && parts[1].allSatisfy { $0.isASCII && $0.isNumber } && parts[2] == "json"
    }

    static func checksum(_ url: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var digest = SHA256()
        while let chunk = try handle.read(upToCount: 256 * 1024), !chunk.isEmpty {
            digest.update(data: chunk)
        }
        return digest.finalize().map { String(format: "%02x", $0) }.joined()
    }
}
