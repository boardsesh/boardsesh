import AuthenticationServices
import Foundation
import Observation
import SwiftUI

@MainActor @Observable
final class AccountSession {
    private var credentials: AccountCredentials?
    private(set) var restoreFailed = false
    private var loaded = false
    @ObservationIgnored private var generation = UUID()
    @ObservationIgnored private var refresh: Task<String, Error>?

    var userID: String? { credentials?.userId }
    var userName: String? { credentials?.displayName }
    var token: String? {
        guard let credentials, let expiration = credentials.expiration, expiration > .now else { return nil }
        return credentials.jwt
    }

    func restore() async {
        guard !loaded else { return }
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-NativeUITests") { loaded = true; return }
        #endif
        do {
            credentials = try SessionKeychain.read()
            loaded = true
            restoreFailed = false
        } catch {
            restoreFailed = true
            return
        }
        _ = try? await accessToken()
    }

    /// Join an in-flight rotation. A late reply must never replace a newer session.
    func accessToken() async throws -> String? {
        if !loaded { await restore() }
        guard loaded else { throw AccountError.keychain }
        guard let credentials else { return nil }
        if let expiration = credentials.expiration, expiration.timeIntervalSinceNow > 60 {
            return credentials.jwt
        }
        let owner = generation
        let task: Task<String, Error>
        if let refresh {
            task = refresh
        } else {
            task = Task {
                defer { if generation == owner { refresh = nil } }
                do {
                    var rotated = try await NativeAuth.authenticate(.refresh, ["refreshToken": credentials.refreshToken])
                    guard generation == owner, rotated.userId == userID else {
                        NativeAuth.revoke(rotated)
                        throw CancellationError()
                    }
                    rotated.displayName = self.credentials?.displayName
                    try SessionKeychain.save(rotated)
                    self.credentials = rotated
                    return rotated.jwt
                } catch AccountError.rejected where generation == owner {
                    try clear()
                    throw AccountError.expired
                }
            }
            refresh = task
        }
        let jwt = try await task.value
        guard owner == generation else { throw CancellationError() }
        return jwt
    }

    func signIn(_ endpoint: NativeAuth.Endpoint, fields: [String: String]) async throws {
        guard credentials == nil, !restoreFailed else { throw AccountError.keychain }
        let owner = generation
        var received = try await NativeAuth.authenticate(endpoint, fields)
        guard generation == owner, credentials == nil, !Task.isCancelled else {
            NativeAuth.revoke(received)
            throw CancellationError()
        }
        received.displayName = fields["name"]
        do {
            try SessionKeychain.save(received)
        } catch {
            NativeAuth.revoke(received)
            throw error
        }
        generation = UUID()
        loaded = true
        credentials = received
    }

    func updateName(_ name: String?, userID: String) throws {
        guard var credentials, credentials.userId == userID, credentials.displayName != name else { return }
        credentials.displayName = name
        try SessionKeychain.save(credentials)
        self.credentials = credentials
    }

    private func clear() throws {
        try SessionKeychain.clear()
        generation = UUID()
        refresh = nil
        credentials = nil
    }

    func signOut() throws {
        guard let credentials else { return }
        try clear()
        NativeAuth.revoke(credentials)
    }
}

enum AccountProvider: String {
    case apple, google

    /// Use the same one-time handoff as the installed client's system-browser fallback.
    @MainActor func authenticate(using browser: WebAuthenticationSession) async throws -> String {
        let attempt = UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "")
        let web = URL(string: "https://www.boardsesh.com")!
        let callback = web.appending(path: "api/auth/native/callback").appending(queryItems: [
            URLQueryItem(name: "next", value: "/"),
            URLQueryItem(name: "provider", value: rawValue),
            URLQueryItem(name: "attemptId", value: attempt)
        ])
        let start = web.appending(path: "auth/native-start").appending(queryItems: [
            URLQueryItem(name: "provider", value: rawValue),
            URLQueryItem(name: "callbackUrl", value: callback.absoluteString)
        ])
        let scheme = "com.boardsesh.app"
        let reply = try await browser.authenticate(
            using: start, callback: .customScheme(scheme), preferredBrowserSession: .ephemeral,
            additionalHeaderFields: [:]
        )
        guard let components = URLComponents(url: reply, resolvingAgainstBaseURL: false),
              components.scheme == scheme, components.host == "auth", components.path == "/callback",
              let items = components.queryItems, !items.contains(where: { $0.name == "error" }),
              let transfer = items.first(where: { $0.name == "transferToken" })?.value, !transfer.isEmpty
        else { throw AccountError.rejected }
        return transfer
    }
}
