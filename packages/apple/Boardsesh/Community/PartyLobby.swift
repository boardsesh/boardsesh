import SwiftUI

struct PartyLobby: View {
    @Environment(AppStore.self) private var store
    @State private var invite = ""
    @State private var name = ""
    @State private var sessions: [Listing] = []
    @State private var failed = false
    @State private var hosting = false

    private struct Listing: Identifiable, Decodable {
        let id: String
        let name, boardType: String?
        let participantCount: Int
    }

    static func sessionID(_ invite: String) -> String? {
        let trimmed = invite.trimmingCharacters(in: .whitespacesAndNewlines)
        var identifier = trimmed
        if let url = URL(string: trimmed), let scheme = url.scheme {
            let path = url.pathComponents
            guard (scheme == "https" && ["boardsesh.com", "www.boardsesh.com"].contains(url.host ?? "")
                   && path.dropLast().last == "join") ||
                    (["com.boardsesh.app", "boardsesh-native"].contains(scheme) && url.host == "join" && path.count == 2) else { return nil }
            identifier = url.lastPathComponent
        }
        guard identifier.range(of: "^[A-Za-z0-9-]{1,100}$", options: .regularExpression) != nil else { return nil }
        return identifier
    }

    var body: some View {
        List {
            Section("Join a session") {
                TextField("Invite link or session ID", text: $invite)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                if let id = Self.sessionID(invite) {
                    NavigationLink("Preview session") { PartyInviteView(sessionID: id) }
                } else if !invite.isEmpty {
                    Text("Paste a Boardsesh join link or session ID.").foregroundStyle(.secondary)
                }
            }
            Section {
                if store.userId != nil {
                    LabeledContent(Catalog.title(for: store.board), value: "\(store.board.angle)°")
                    TextField("Session name", text: $name)
                    Button("Start session", systemImage: "play.fill") { hosting = true }
                        .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || name.count > 100)
                } else {
                    Button("Sign in to start a session") { store.showSettings = true }
                }
            } header: {
                Text("Host a session")
            } footer: {
                Text("Anyone with your link can join. Your location stays private.")
            }
            if store.userId != nil {
                Section("Live now") {
                    if failed {
                        CommunityRetry { await load() }
                    } else if sessions.isEmpty {
                        Text("No one in your crew is climbing yet.").foregroundStyle(.secondary)
                    }
                    ForEach(sessions) { session in
                        NavigationLink {
                            PartyInviteView(sessionID: session.id)
                        } label: {
                            VStack(alignment: .leading) {
                                Text(session.name ?? session.boardType?.capitalized ?? String(localized: "Live session"))
                                Text("\(session.participantCount) climbing now")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle("Climb together")
        .task { await load() }
        .refreshable { await load() }
        .sheet(isPresented: $hosting) {
            PartyRoom(request: .start(name: name, board: store.board))
        }
    }

    private func load() async {
        guard store.userId != nil else { return }
        struct Response: Decodable { let followedLiveSessions: [Listing] }
        do {
            let result: Response = try await store.api.query("""
                query LiveRooms { followedLiveSessions { id: sessionId name boardType participantCount } }
                """)
            sessions = result.followedLiveSessions
            failed = false
        } catch {
            failed = !Task.isCancelled
        }
    }
}

struct PartyInviteView: View {
    @Environment(AppStore.self) private var store
    let sessionID: String
    @State private var session: PartySession?
    @State private var loading = true
    @State private var failed = false
    @State private var joining = false
    @State private var guestName = ""

    var body: some View {
        List {
            if let session {
                Section {
                    Text(session.name ?? String(localized: "Climbing session")).font(.title2.bold())
                    if let board = session.board {
                        LabeledContent(Catalog.title(for: board), value: "\(board.angle)°")
                    }
                    if store.userId == nil {
                        TextField("Your name", text: $guestName)
                    }
                    Button("Join session", systemImage: "person.badge.plus") { joining = true }
                        .buttonStyle(.glassProminent)
                        .disabled(guestName.count > 50)
                }
                PartyRoster(session: session)
            } else if loading {
                ProgressView("Checking invite…")
            } else if failed {
                CommunityRetry { await load() }
            } else {
                ContentUnavailableView("Session unavailable", systemImage: "person.2.slash",
                                       description: Text("Check the invite or ask your crew for a new link."))
            }
        }
        .navigationTitle("Join session")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: sessionID) { await load() }
        .sheet(isPresented: $joining) {
            if let session {
                PartyRoom(request: .join(id: session.id, path: session.boardPath,
                                         username: store.userName ?? (guestName.isEmpty ? nil : guestName)))
            }
        }
    }

    private func load() async {
        struct Response: Decodable { let session: PartySession? }
        loading = true
        defer { loading = false }
        do {
            let result: Response = try await store.api.query("""
                query PreviewRoom($id: ID!) { session(sessionId: $id) { \(PartyRequest.summary) } }
                """, variables: ["id": sessionID])
            session = result.session
            failed = false
        } catch {
            failed = !Task.isCancelled
        }
    }
}

private struct PartyRoster: View {
    let session: PartySession

    var body: some View {
        Section("Crew") {
            ForEach(session.users) { user in
                Label(user.username, systemImage: user.connectionState == "CONNECTED" ? "person.fill" : "wifi.slash")
            }
        }
    }
}

private struct PartyRoom: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var connection = PartyConnection()
    @State private var credentialFailure = false
    let request: PartyRequest

    var body: some View {
        NavigationStack {
            List {
                if let room = connection.room {
                    if let current = room.queueState?.currentClimbQueueItem {
                        Section("Now climbing") { slotRow(current, in: room, active: true) }
                    }
                    Section("Shared queue") {
                        ForEach(room.queueState?.queue ?? []) { slot in
                            if slot.id != room.queueState?.currentClimbQueueItem?.id {
                                slotRow(slot, in: room, active: false)
                            }
                        }
                        Menu("Add from your queue", systemImage: "plus") {
                            ForEach(store.queue.filter { $0.board.hardwareKey == room.board?.hardwareKey }) { climb in
                                Button(climb.name) { Task { await connection.submit(climb) } }
                            }
                        }
                        .disabled(connection.writing || !store.queue.contains { $0.board.hardwareKey == room.board?.hardwareKey })
                    }
                    PartyRoster(session: room)
                } else if connection.ended {
                    ContentUnavailableView("Session ended", systemImage: "flag.checkered")
                } else if connection.disconnected || credentialFailure {
                    ContentUnavailableView("Connection lost", systemImage: "wifi.slash",
                                           description: Text("Close this sheet and rejoin from your crew’s link."))
                } else {
                    ProgressView("Connecting…")
                }
            }
            .navigationTitle(connection.room?.name ?? String(localized: "Session"))
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(connection.room == nil ? "Close" : "Leave") {
                        Task { await connection.leave(); dismiss() }
                    }
                }
                if let id = connection.room?.id, let url = URL(string: "https://www.boardsesh.com/join/\(id)") {
                    ToolbarItem(placement: .primaryAction) { ShareLink(item: url) }
                }
            }
            .alert("Couldn’t update the shared queue", isPresented: $connection.writeFailure) {
                Button("OK") {}
            }
        }
        .interactiveDismissDisabled(connection.room != nil)
        .task {
            do {
                let token = try await store.account.accessToken()
                guard !Task.isCancelled, store.account.userID == store.userId else { return }
                await connection.connect(request, endpoint: store.api.endpoint, token: token)
            } catch {
                credentialFailure = true
            }
        }
        .onDisappear { connection.disconnect() }
    }

    @ViewBuilder
    private func slotRow(_ slot: PartySession.Slot, in room: PartySession, active: Bool) -> some View {
        if let climb = slot.climb.resolve(room.board) {
            NavigationLink { ClimbDetailView(climb: climb) } label: { ClimbRow(climb: climb) }
            if !active {
                Button("Play for everyone", systemImage: "play.fill") {
                    Task { await connection.submit(climb, slot: slot.id) }
                }
                .accessibilityLabel("Play \(climb.name) for everyone")
                .disabled(connection.writing)
            }
        } else {
            LabeledContent(slot.climb.name, value: slot.climb.difficulty)
        }
    }
}
