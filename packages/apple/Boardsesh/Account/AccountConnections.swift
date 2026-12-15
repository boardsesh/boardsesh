import SwiftUI

struct ConnectedAppsView: View {
    private struct AppConnection: Decodable, Identifiable {
        let connectionId: String
        let name: String?
        let publisherName: String?
        let scopes: [String]
        let connectedAt: String
        let lastUsedAt: String?
        let suspended: Bool
        var id: String { connectionId }
        var title: String { name ?? String(localized: "Unnamed app") }

        func date(_ timestamp: String) -> String {
            let parser = ISO8601DateFormatter()
            parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            let date = parser.date(from: timestamp) ?? ISO8601DateFormatter().date(from: timestamp)
            return date?.formatted(date: .abbreviated, time: .omitted) ?? timestamp
        }
    }

    private struct Reply: Decodable {
        struct Connections: Decodable { let apps: [AppConnection] }
        let myConnectedApps: Connections
    }

    @Environment(AppStore.self) private var store
    @State private var connections: [AppConnection]?
    @State private var busy = false
    @State private var failure: String?
    let owner: String

    var body: some View {
        List {
            if let connections {
                if connections.isEmpty {
                    ContentUnavailableView("No connected apps", systemImage: "link")
                }
                ForEach(connections) { app in
                    Section {
                        if let publisher = app.publisherName { LabeledContent("Publisher", value: publisher) }
                        LabeledContent("Connected", value: app.date(app.connectedAt))
                        if let lastUsed = app.lastUsedAt { LabeledContent("Last used", value: app.date(lastUsed)) }
                        if app.suspended { Label("Access suspended", systemImage: "pause.circle") }
                        DisclosureGroup("Permissions") {
                            ForEach(app.scopes, id: \.self) { scope in
                                switch scope {
                                case "profile:read": Text("See your name and photo")
                                case "logbook:read": Text("Read all ticks, including private ones")
                                case "sessions:read": Text("Read completed sessions, recaps and workouts")
                                case "workouts:read": Text("Read workouts this app created and their results")
                                case "workouts:write": Text("Create and cancel planned workouts")
                                case "offline_access": Text("Keep access while you’re away")
                                default: Text(scope)
                                }
                            }
                        }
                        DisconnectButton(name: app.title) { Task { await disconnect(app) } }
                    } header: {
                        Text(app.title)
                    }
                }
            }
            if busy { ProgressView() }
            if let failure {
                Text(failure).foregroundStyle(.red)
                Button("Try again") { Task { await load() } }
            }
        }
        .disabled(busy)
        .navigationTitle("Connected apps")
        .task { await load() }
        .refreshable { await load() }
    }

    private func load() async {
        guard !busy, store.account.userID == owner else { return }
        busy = true
        failure = nil
        defer { busy = false }
        do {
            let result: Reply = try await store.api.query("""
                query GetMyConnectedApps {
                    myConnectedApps {
                        apps { connectionId name publisherName scopes connectedAt lastUsedAt suspended }
                    }
                }
                """)
            connections = result.myConnectedApps.apps
        } catch { failure = error.localizedDescription }
    }

    private func disconnect(_ app: AppConnection) async {
        guard !busy, store.account.userID == owner else { return }
        busy = true
        failure = nil
        defer { busy = false }
        do {
            struct Result: Decodable { let disconnectApp: Bool }
            let reply: Result = try await store.api.query("""
                mutation DisconnectApp($connectionId: ID!) { disconnectApp(connectionId: $connectionId) }
                """, variables: ["connectionId": app.id])
            guard reply.disconnectApp else { throw URLError(.badServerResponse) }
            connections?.removeAll { $0.id == app.id }
        } catch { failure = error.localizedDescription }
    }
}

private struct DisconnectButton: View {
    let name: String
    let disconnect: () -> Void
    @State private var confirming = false

    var body: some View {
        Button("Disconnect", role: .destructive) { confirming = true }
            .confirmationDialog("Disconnect \(name)?", isPresented: $confirming, titleVisibility: .visible) {
                Button("Disconnect", role: .destructive, action: disconnect)
            } message: {
                Text("The app loses access and unfinished workouts from it will stop. It may still have copies of your data.")
            }
    }
}

struct FollowRequestsView: View {
    private struct Request: Decodable {
        let requesterId: String
        let displayName: String?
    }

    @Environment(AppStore.self) private var store
    let owner: String
    @State private var requests: [Request]?
    @State private var busy = false
    @State private var failure: String?

    var body: some View {
        List {
            if let requests {
                if requests.isEmpty {
                    ContentUnavailableView("No pending requests", systemImage: "person.badge.clock")
                }
                ForEach(requests, id: \.requesterId) { request in
                    VStack(alignment: .leading, spacing: 12) {
                        NavigationLink(request.displayName ?? "Climber") {
                            ClimberProfile(userID: request.requesterId)
                        }
                        HStack {
                            Button("Approve") { Task { await respond(request, approve: true) } }
                                .buttonStyle(.glassProminent)
                            Button("Decline") { Task { await respond(request, approve: false) } }
                                .buttonStyle(.glass)
                        }
                        .controlSize(.large)
                    }
                }
            }
            if busy { ProgressView() }
            if let failure {
                Text(failure).foregroundStyle(.red)
                Button("Reload") { Task { await load() } }
            }
        }
        .disabled(busy)
        .navigationTitle("Follow requests")
        .task { await load() }
        .refreshable { await load() }
    }

    private func load() async {
        guard !busy, store.account.userID == owner else { return }
        busy = true
        failure = nil
        defer { busy = false }
        do {
            struct Reply: Decodable { let incomingFollowRequests: [Request] }
            let result: Reply = try await store.api.query("""
                query IncomingFollowRequests { incomingFollowRequests { requesterId displayName } }
                """)
            requests = result.incomingFollowRequests
        } catch { failure = error.localizedDescription }
    }

    private func respond(_ request: Request, approve: Bool) async {
        guard !busy, store.account.userID == owner else { return }
        busy = true
        failure = nil
        defer { busy = false }
        do {
            struct Reply: Decodable { let changed: Bool }
            let field = approve ? "approveFollowRequest" : "declineFollowRequest"
            let result: Reply = try await store.api.query("""
                mutation Respond($userId: ID!) { changed: \(field)(userId: $userId) }
                """, variables: ["userId": request.requesterId])
            guard result.changed else { throw URLError(.badServerResponse) }
            requests?.removeAll { $0.requesterId == request.requesterId }
        } catch { failure = error.localizedDescription }
    }
}
