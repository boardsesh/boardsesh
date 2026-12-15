import Foundation
import Security

struct AccountCredentials: Codable {
    let userId: String
    let jwt: String
    let refreshToken: String
    let expiresAt: String
    var displayName: String?

    var expiration: Date? {
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let timestamp = parser.date(from: expiresAt) { return timestamp }
        parser.formatOptions = [.withInternetDateTime]
        return parser.date(from: expiresAt)
    }
}

enum AccountError: LocalizedError {
    case keychain, invalidReply, rejected, duplicate, unavailable, limited, invalidInput, expired

    var errorDescription: String? {
        switch self {
        case .keychain: "Unlock this device and try again. Boardsesh couldn’t access your saved session."
        case .invalidReply: "Boardsesh couldn’t verify the sign-in response. Try again."
        case .rejected: "Sign-in failed. Check your details or try another sign-in method."
        case .duplicate: "An account with this email already exists. Try signing in."
        case .unavailable: "Can’t reach Boardsesh. Check your connection and try again."
        case .limited: "Too many requests. Wait a few minutes before trying again."
        case .invalidInput: "Check the details you entered and try again."
        case .expired: "Your session expired. Sign in again."
        }
    }
}

/// Store access and refresh credentials together so rotation replaces one Keychain item.
enum SessionKeychain {
    private static var query: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: (Bundle.main.bundleIdentifier ?? "com.boardsesh") + ".session",
            kSecAttrAccount as String: "current"
        ]
    }

    static func read() throws -> AccountCredentials? {
        var attributes = query
        attributes[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(attributes as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let bytes = item as? Data,
              let credentials = try? JSONDecoder().decode(AccountCredentials.self, from: bytes)
        else { throw AccountError.keychain }
        return credentials
    }

    static func save(_ credentials: AccountCredentials) throws {
        let updates: [String: Any] = [
            kSecValueData as String: try JSONEncoder().encode(credentials),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        var status = SecItemUpdate(query as CFDictionary, updates as CFDictionary)
        if status == errSecItemNotFound {
            let attributes = query.merging(updates) { _, replacement in replacement }
            status = SecItemAdd(attributes as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw AccountError.keychain }
    }

    static func clear() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw AccountError.keychain }
    }
}

private final class RejectAuthRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession, task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}

enum NativeAuth {
    enum Endpoint: String {
        case credentials, register, exchange, refresh, revoke, forgotPassword

        var url: URL {
            if self == .forgotPassword {
                return URL(string: "https://www.boardsesh.com/api/auth/forgot-password")!
            }
            return URL(string: "https://ws.boardsesh.com/auth/native/")!.appending(path: rawValue)
        }
    }

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForRequest = 15
        return URLSession(configuration: config, delegate: RejectAuthRedirects(), delegateQueue: nil)
    }()

    @discardableResult
    static func post(_ endpoint: Endpoint, _ fields: [String: String]) async throws -> Data {
        var request = URLRequest(url: endpoint.url)
        request.httpMethod = "POST"
        request.httpBody = try JSONEncoder().encode(fields)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "unknown"
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "unknown"
        request.setValue("boardsesh-mobile/\(version) (ios; build \(build))", forHTTPHeaderField: "x-boardsesh-client")
        let (body, response) = try await session.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw AccountError.unavailable }
        switch response.statusCode {
        case 200..<300: return body
        case 400, 422: throw AccountError.invalidInput
        case 401, 403: throw AccountError.rejected
        case 409: throw AccountError.duplicate
        case 429: throw AccountError.limited
        default: throw AccountError.unavailable
        }
    }

    static func authenticate(_ endpoint: Endpoint, _ fields: [String: String]) async throws -> AccountCredentials {
        let bytes = try await post(endpoint, fields)
        guard let session = try? JSONDecoder().decode(AccountCredentials.self, from: bytes),
              !session.userId.isEmpty, !session.jwt.isEmpty, !session.refreshToken.isEmpty,
              let expiration = session.expiration, expiration > Date.now
        else { throw AccountError.invalidReply }
        return session
    }

    static func revoke(_ session: AccountCredentials) {
        Task { try? await post(.revoke, ["refreshToken": session.refreshToken]) }
    }
}
