import Foundation

private struct GraphQLResponse<Payload: Decodable & Sendable>: Decodable {
    let data: Payload?
    let errors: [GraphQLFailure]?
}

private struct GraphQLFailure: Decodable, LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

@MainActor
struct GraphQLClient {
    let endpoint = URL(string: "https://ws.boardsesh.com/graphql")!
    let account: AccountSession
    let owner: String?

    func query<Payload: Decodable & Sendable>(_ document: String, variables: [String: Any] = [:]) async throws -> Payload {
        guard owner == account.userID else { throw CancellationError() }
        var request = URLRequest(url: endpoint, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["query": document, "variables": variables])
        if let token = try await account.accessToken() {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        guard owner == account.userID else { throw CancellationError() }
        let (bytes, response) = try await URLSession.shared.data(for: request)
        try Task.checkCancellation()
        guard owner == account.userID else { throw CancellationError() }
        guard let response = response as? HTTPURLResponse, (200..<300).contains(response.statusCode) else {
            throw URLError(.badServerResponse)
        }
        let payload: Payload = try await Self.decode(bytes)
        guard owner == account.userID else { throw CancellationError() }
        return payload
    }

    nonisolated private static func decode<Payload: Decodable & Sendable>(_ bytes: Data) async throws -> Payload {
        let envelope = try JSONDecoder().decode(GraphQLResponse<Payload>.self, from: bytes)
        if let failure = envelope.errors?.first { throw failure }
        guard let result = envelope.data else { throw URLError(.cannotDecodeContentData) }
        return result
    }
}
