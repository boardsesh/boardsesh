import SwiftUI

struct CommunityView: View {
    @Environment(AppStore.self) private var store
    @State private var following = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    NavigationLink {
                        PartyLobby()
                    } label: {
                        Label("Climb together", systemImage: "person.2.wave.2")
                            .font(.headline)
                            .padding(.vertical, 6)
                    }
                    NavigationLink {
                        CommunityDirectory()
                    } label: {
                        Label("Find gyms and climbers", systemImage: "map")
                            .padding(.vertical, 6)
                    }
                }
                Section {
                    Picker("Show activity", selection: $following) {
                        Text("Trending").tag(false)
                        Text("Following").tag(true)
                    }
                    .pickerStyle(.segmented)
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)

                    if following && store.userId == nil {
                        ContentUnavailableView {
                            Label("Find your crew", systemImage: "person.2")
                        } description: {
                            Text("Sign in to see who’s climbing.")
                        } actions: {
                            Button("Sign in") { store.showSettings = true }
                                .buttonStyle(.glassProminent)
                        }
                    } else {
                        ActivityStream(following: following).id(following)
                    }
                }
            }
            .navigationTitle("Home")
            .toolbar {
                Button("Settings", systemImage: "person.crop.circle") { store.showSettings = true }
            }
        }
        // Drop personal results and active room subscriptions when the viewer changes.
        .id(store.userId)
    }
}

private struct ActivityStream: View {
    @Environment(AppStore.self) private var store
    let following: Bool
    @State private var events: [CommunityEvent] = []
    @State private var cursor: String?
    @State private var loading = false
    @State private var fetched = false
    @State private var failed = false

    var body: some View {
        ForEach(events) { event in
            if let actor = event.actorId {
                NavigationLink {
                    ClimberProfile(userID: actor)
                } label: {
                    HStack {
                        CommunityPhoto(url: event.actorAvatarUrl)
                        Text(event.actorDisplayName ?? String(localized: "Climber")).font(.headline)
                        Spacer()
                        if let date = event.date {
                            Text(date, style: .relative).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            VStack(alignment: .leading, spacing: 10) {
                Label(event.action, systemImage: event.symbol)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(.secondary)
                if let climb = event.climb(on: store.board) {
                    NavigationLink {
                        ClimbDetailView(climb: climb)
                    } label: {
                        ClimbRow(climb: climb)
                    }
                    .contextMenu { ClimbActions(climb: climb) }
                } else if let name = event.climbName {
                    Text(name).font(.headline)
                }
                if let note = event.commentBody ?? event.comment, !note.isEmpty {
                    Text(note).font(.callout).textSelection(.enabled)
                }
            }
            .buttonStyle(.plain)
            .padding(.vertical, 8)
        }
        if !fetched || loading {
            ProgressView("Loading activity…")
                .task { if !fetched { await fetch(reset: true) } }
        } else if failed {
            CommunityRetry { await fetch() }
        } else if events.isEmpty {
            ContentUnavailableView("No activity yet", systemImage: "figure.climbing",
                                   description: Text("Check back after the next session."))
        } else if cursor != nil {
            Button("Earlier activity") { Task { await fetch() } }
        }
        Button("Refresh feed", systemImage: "arrow.clockwise") {
            Task { await fetch(reset: true) }
        }
        .disabled(loading)
    }

    private func fetch(reset: Bool = false) async {
        guard !loading else { return }
        loading = true
        defer {
            if !Task.isCancelled { fetched = true }
            loading = false
        }
        do {
            let field = following ? "activityFeed" : "trendingFeed"
            var input: [String: Any] = ["limit": 20]
            if following { input["followingOnly"] = true }
            if let cursor, !reset { input["cursor"] = cursor }
            let result: ActivityResponse = try await store.api.query("""
                query CommunityFeed($input: ActivityFeedInput!) {
                  feed: \(field)(input: $input) {
                    items {
                      id type actorId actorDisplayName actorAvatarUrl createdAt status commentBody comment
                      climbName climbUuid frames layoutId setterUsername gradeName difficultyName angle boardType
                      renderBoard { layoutId sizeId setIds } isMirror ascensionistCount qualityAverage
                    }
                    cursor hasMore
                  }
                }
                """, variables: ["input": input])
            try Task.checkCancellation()
            if reset { events = [] }
            var known = Set(events.map(\.id))
            events += result.feed.items.filter { known.insert($0.id).inserted }
            cursor = result.feed.hasMore ? result.feed.cursor : nil
            failed = false
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }
}

private struct ActivityResponse: Decodable {
    struct Page: Decodable {
        let items: [CommunityEvent]
        let cursor: String?
        let hasMore: Bool
    }
    let feed: Page
}

private struct CommunityEvent: Decodable, Identifiable {
    struct Geometry: Decodable {
        let layoutId: Int
        let sizeId: Int
        let setIds: [Int]
    }
    let id, type, createdAt: String
    let actorId, actorDisplayName, actorAvatarUrl, status, comment, commentBody: String?
    let climbName, climbUuid, boardType, setterUsername, frames, gradeName, difficultyName: String?
    let angle, layoutId, ascensionistCount: Int?
    let qualityAverage: Double?
    let isMirror: Bool?
    let renderBoard: Geometry?

    func climb(on preferred: BoardConfig) -> Climb? {
        guard let climbUuid, let climbName, let frames, !frames.isEmpty, let boardType,
              let angle else { return nil }
        let board: BoardConfig
        if let renderBoard {
            board = BoardConfig(boardName: boardType, layoutId: renderBoard.layoutId,
                                sizeId: renderBoard.sizeId, setIds: renderBoard.setIds, angle: angle)
        } else if let layoutId, boardType != "woods",
                  var match = ([preferred] + Catalog.boards).first(where: {
                      $0.boardName == boardType && $0.layoutId == layoutId
                  }) {
            match.angle = angle
            board = match
        } else {
            return nil
        }
        return Climb(uuid: climbUuid, name: climbName, setter: setterUsername ?? "",
                     difficulty: gradeName ?? difficultyName ?? "", frames: frames, board: board,
                     stars: qualityAverage ?? 0, ascents: ascensionistCount ?? 0, mirrored: isMirror ?? false)
    }

    var date: Date? {
        (try? Date(createdAt, strategy: .iso8601.time(includingFractionalSeconds: true))) ??
        (try? Date(createdAt, strategy: .iso8601))
    }

    var action: LocalizedStringKey {
        switch type {
        case "new_climb": "Set a climb"
        case "comment": "Left a comment"
        case "session_summary": "Finished a session"
        case "proposal_approved": "Proposal approved"
        default: status == "flash" ? "Flash" : status == "attempt" ? "Attempt" : "Send"
        }
    }

    var symbol: String {
        switch type {
        case "new_climb": "plus.circle"
        case "comment": "bubble.left"
        case "session_summary": "flag.checkered"
        case "proposal_approved": "checkmark.seal"
        default: status == "flash" ? "bolt.fill" : "figure.climbing"
        }
    }
}

struct CommunityPhoto: View {
    let url: String?
    var diameter: CGFloat = 40

    var body: some View {
        AsyncImage(url: url.flatMap { $0.hasPrefix("https://") ? URL(string: $0) : nil }) { phase in
            if let image = phase.image {
                image.resizable().scaledToFill()
            } else {
                Image(systemName: "person.crop.circle.fill")
                    .resizable().foregroundStyle(.secondary)
            }
        }
        .frame(width: diameter, height: diameter)
        .clipShape(.circle)
        .accessibilityHidden(true)
    }
}

struct CommunityRetry: View {
    let retry: () async -> Void

    var body: some View {
        ContentUnavailableView {
            Label("Couldn’t connect", systemImage: "wifi.exclamationmark")
        } actions: {
            Button("Try again") { Task { await retry() } }.buttonStyle(.glass)
        }
    }
}
