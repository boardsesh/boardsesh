import SwiftUI

private struct AccountPlaylist: Decodable, Identifiable {
    let uuid: String
    let name: String
    let boardType: String
    let layoutId: Int?
    let userRole: String?
    let climbCount: Int
    var id: String { uuid }

    func accepts(_ climb: Climb) -> Bool {
        !climb.uuid.hasPrefix("local-") && ["owner", "editor"].contains(userRole ?? "")
            && climb.board.boardName == boardType
            && (layoutId == nil || layoutId == climb.board.layoutId)
    }
}

private struct PlaylistResponse: Decodable {
    struct Page: Decodable {
        let playlists: [AccountPlaylist]
        let hasMore: Bool
    }
    let allUserPlaylists: Page
}

private struct PlaylistPrivacy: Decodable {
    struct Revision: Decodable { let privacyRevision: Int }
    let privacySettings: Revision
}

private struct PlaylistCreation: Decodable {
    let createPlaylist: AccountPlaylist
}

private struct PlaylistAddition: Decodable {
    struct Entry: Decodable { let climbUuid: String }
    let addClimbToPlaylist: Entry
}

struct AccountPlaylists: View {
    @Environment(AppStore.self) private var store
    @State private var playlists: [AccountPlaylist] = []
    @State private var page = 0
    @State private var hasMore = true
    @State private var loading = false
    @State private var message: String?
    @State private var naming = false
    @State private var draft = ""
    @State private var draftID = UUID()
    let adding: Climb?
    let close: () -> Void

    var body: some View {
        Section("Boardsesh account") {
            if adding?.uuid.hasPrefix("local-") != true {
                Button("New private playlist", systemImage: "lock.circle") { naming = true }
                    .disabled(loading)
                    .alert("Private playlist", isPresented: $naming) {
                        TextField("Playlist name", text: $draft)
                        Button("Cancel", role: .cancel) {
                            draft = ""
                            draftID = UUID()
                        }
                        Button("Create") { Task { await create() } }
                            .disabled(playlistName.isEmpty || playlistName.utf16.count > 100)
                    } message: {
                        Text("Only you can see this playlist on \(Catalog.title(for: adding?.board ?? store.board)).")
                    }
            }
            if adding == nil {
                ForEach(LogbookList.allCases, id: \.self) { smart in
                    NavigationLink {
                        AccountClimbs(source: .smart(smart))
                    } label: {
                        Label(smart.title, systemImage: smart.symbol)
                    }
                }
            }
            ForEach(playlists) { playlist in
                if let adding {
                    if playlist.accepts(adding) {
                        Button(playlist.name, systemImage: "plus") {
                            Task { await add(adding, to: playlist) }
                        }
                        .disabled(loading)
                    }
                } else {
                    NavigationLink {
                        AccountClimbs(source: .playlist(playlist))
                    } label: {
                        Label(playlist.name, systemImage: "list.bullet")
                            .badge(playlist.climbCount)
                    }
                }
            }
            if let message {
                Text(message).foregroundStyle(.secondary)
            }
            if loading {
                ProgressView()
            } else if hasMore {
                Button("Load playlists") { Task { await fetch() } }
            } else if let adding, !playlists.contains(where: { $0.accepts(adding) }) {
                Text("No editable playlists for this board.").foregroundStyle(.secondary)
            }
        }
        .task { if page == 0 { await fetch() } }
    }

    private var playlistName: String {
        draft.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func create() async {
        guard !loading else { return }
        loading = true
        message = nil
        let board = adding?.board ?? store.board
        do {
            let privacy: PlaylistPrivacy = try await store.api.query("""
                query LibraryPrivacy { privacySettings { privacyRevision } }
                """)
            let input: [String: Any] = [
                "name": playlistName, "uuid": draftID.uuidString.lowercased(),
                "boardType": board.boardName, "layoutId": board.layoutId,
                "privacy": ["audience": "only_me", "privacyRevision": privacy.privacySettings.privacyRevision] as [String: Any]
            ]
            let result: PlaylistCreation = try await store.api.query("""
                mutation CreatePrivatePlaylist($input: CreatePlaylistInput!) {
                    createPlaylist(input: $input) { uuid name boardType layoutId userRole climbCount }
                }
                """, variables: ["input": input])
            let playlist = result.createPlaylist
            if !playlists.contains(where: { $0.uuid == playlist.uuid }) {
                playlists.insert(playlist, at: 0)
            }
            draft = ""
            draftID = UUID()
            loading = false
            if let adding { await add(adding, to: playlist) }
        } catch {
            loading = false
            message = error.localizedDescription
        }
    }

    private func fetch() async {
        guard !loading else { return }
        loading = true
        message = nil
        defer { loading = false }
        do {
            let result: PlaylistResponse = try await store.api.query("""
                query LibraryPlaylists($page: Int!) {
                    allUserPlaylists(input: {source: ALL, page: $page, pageSize: 30}) {
                        playlists { uuid name boardType layoutId userRole climbCount }
                        hasMore
                    }
                }
                """, variables: ["page": page])
            try Task.checkCancellation()
            let loaded = Set(playlists.map(\.uuid))
            playlists += result.allUserPlaylists.playlists.filter { !loaded.contains($0.uuid) }
            hasMore = result.allUserPlaylists.hasMore
            page += 1
        } catch {
            if !Task.isCancelled { message = error.localizedDescription }
        }
    }

    private func add(_ climb: Climb, to playlist: AccountPlaylist) async {
        guard !loading else { return }
        loading = true
        message = nil
        defer { loading = false }
        do {
            let _: PlaylistAddition = try await store.api.query("""
                mutation LibraryAdd($input: AddClimbToPlaylistInput!) {
                    addClimbToPlaylist(input: $input) { climbUuid }
                }
                """, variables: ["input": [
                    "playlistId": playlist.uuid, "climbUuid": climb.uuid, "angle": climb.board.angle
                ] as [String: Any]])
            close()
        } catch {
            message = error.localizedDescription
        }
    }
}

private enum LogbookList: String, CaseIterable {
    case liked = "LIKED_CLIMBS"
    case projects = "PROJECTS"
    case best = "FIVE_STARS"
    case repeats = "MOST_REPEATED"

    var title: String {
        switch self {
        case .liked: String(localized: "Liked climbs")
        case .projects: String(localized: "Projects")
        case .best: String(localized: "Five stars")
        case .repeats: String(localized: "Most repeated")
        }
    }

    var symbol: String {
        switch self {
        case .liked: "heart"
        case .projects: "target"
        case .best: "star"
        case .repeats: "repeat"
        }
    }
}

private enum LibrarySource {
    case smart(LogbookList)
    case playlist(AccountPlaylist)

    var title: String {
        switch self {
        case .smart(let list): list.title
        case .playlist(let playlist): playlist.name
        }
    }

    var document: String {
        let operation: String
        switch self {
        case .smart: operation = "query SmartLibrary($input: GetSmartPlaylistInput!) { result: smartPlaylist"
        case .playlist: operation = "query PlaylistLibrary($input: GetPlaylistClimbsInput!) { result: playlistClimbs"
        }
        return """
            \(operation)(input: $input) {
                climbs {
                    boardType layoutId uuid name setter_username difficulty frames angle stars
                    quality_average ascensionist_count description mirrored benchmark_difficulty
                }
                hasMore
            }}
            """
    }
}

private struct LibraryRecord: Decodable {
    let record: CatalogRecord
    let boardType: String?
    let layoutId: Int?
    private enum CodingKeys: CodingKey { case boardType, layoutId }

    init(from decoder: Decoder) throws {
        record = try CatalogRecord(from: decoder)
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        boardType = try fields.decodeIfPresent(String.self, forKey: .boardType)
        layoutId = try fields.decodeIfPresent(Int.self, forKey: .layoutId)
    }

    func climb(for source: LibrarySource, preferred: BoardConfig) -> Climb? {
        let name: String?
        let layout: Int?
        switch source {
        case .playlist(let playlist):
            name = boardType ?? playlist.boardType
            layout = layoutId ?? playlist.layoutId
        case .smart:
            name = boardType
            layout = layoutId
        }
        let required = Set(BoardFrames.decode(record.frames).flatMap { $0.keys })
        guard !required.isEmpty, var board = ([preferred] + Catalog.boards).first(where: {
            $0.boardName == name && $0.layoutId == layout
                && required.isSubset(of: BoardGeometry(board: $0).holds.map(\.id))
        }) else { return nil }
        board.angle = record.angle
        return record.climb(on: board)
    }
}

private struct LibraryResponse: Decodable {
    struct Page: Decodable {
        let climbs: [LibraryRecord]
        let hasMore: Bool
    }
    let result: Page
}

private struct AccountClimbs: View {
    @Environment(AppStore.self) private var store
    @State private var records: [(name: String, climb: Climb?)] = []
    @State private var page = 0
    @State private var hasMore = true
    @State private var loading = false
    @State private var message: String?
    let source: LibrarySource

    var body: some View {
        List {
            let available = records.compactMap(\.climb)
            if !available.isEmpty {
                Button(hasMore ? "Queue loaded climbs" : "Queue all", systemImage: "text.line.first.and.arrowtriangle.forward") {
                    store.enqueue(contentsOf: available)
                }
            }
            ForEach(records.indices, id: \.self) { index in
                let row = records[index]
                if let climb = row.climb {
                    LibraryClimbLink(climb: climb)
                } else {
                    VStack(alignment: .leading) {
                        Text(row.name)
                        Text("Layout unavailable").font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            if let message {
                Text(message).foregroundStyle(.secondary)
            }
            if loading {
                ProgressView()
            } else if hasMore {
                Button(message == nil ? "Load more" : "Try again") {
                    Task { await load() }
                }
            } else if records.isEmpty {
                ContentUnavailableView("No climbs yet", systemImage: "figure.climbing")
            }
        }
        .navigationTitle(source.title)
        .task { if page == 0 { await load() } }
    }

    private func load() async {
        guard let userId = store.userId, !loading else { return }
        loading = true
        message = nil
        defer { loading = false }
        var input: [String: Any] = ["page": page, "pageSize": 30]
        switch source {
        case .smart(let list):
            input["type"] = list.rawValue
            input["userId"] = userId
        case .playlist(let playlist):
            input["playlistId"] = playlist.uuid
        }
        do {
            let response: LibraryResponse = try await store.api.query(source.document, variables: ["input": input])
            try Task.checkCancellation()
            records += response.result.climbs.map { row in
                (row.record.name, row.climb(for: source, preferred: store.board))
            }
            hasMore = response.result.hasMore
            page += 1
        } catch {
            if !Task.isCancelled { message = error.localizedDescription }
        }
    }
}
