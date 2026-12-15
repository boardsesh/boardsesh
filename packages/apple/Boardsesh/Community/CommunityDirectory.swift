import MapKit
import SwiftUI

struct CommunityDirectory: View {
    @State private var query = ""
    @State private var gyms = true

    var body: some View {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        List {
            Picker("Search", selection: $gyms) {
                Text("Gyms").tag(true)
                Text("Climbers").tag(false)
            }
            .pickerStyle(.segmented)
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
            DirectoryResults(term: term, gyms: gyms)
                .id("\(gyms):\(term)")
        }
        .searchable(text: $query, prompt: gyms ? "Gym name or city" : "Climber name")
        .navigationTitle(gyms ? "Gyms" : "Climbers")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct DirectoryResults: View {
    @Environment(AppStore.self) private var store
    let term: String
    let gyms: Bool
    @State private var locations: [GymListing] = []
    @State private var people: [Member] = []
    @State private var loading = true
    @State private var failed = false
    @State private var hasMore = false

    var body: some View {
        ForEach(locations) { gym in
            NavigationLink {
                GymDetails(gym: gym)
            } label: {
                VStack(alignment: .leading, spacing: 5) {
                    Text(gym.name).font(.headline)
                    if let address = gym.address { Text(address).font(.subheadline) }
                    if !gym.boardTypes.isEmpty {
                        Text(gym.boardTypes.map(\.capitalized).joined(separator: " · "))
                            .foregroundStyle(.secondary).font(.caption)
                    }
                }
            }
        }
        ForEach(people) { member in
            NavigationLink {
                ClimberProfile(userID: member.id)
            } label: {
                HStack {
                    CommunityPhoto(url: member.avatarUrl)
                    Text(member.name)
                }
            }
        }
        if !gyms && term.count < 2 {
            ContentUnavailableView("Find a climber", systemImage: "person.2",
                                   description: Text("Enter at least two characters."))
        } else if loading {
            ProgressView("Searching…")
                .task {
                    guard !Task.isCancelled else { return }
                    try? await Task.sleep(for: .milliseconds(450))
                    if !Task.isCancelled { await fetch() }
                }
        } else if failed {
            CommunityRetry { loading = true }
        } else if hasMore {
            Button("Show more") { loading = true }
        } else if locations.isEmpty && people.isEmpty {
            ContentUnavailableView.search(text: term)
        }
    }

    private func fetch() async {
        do {
            if gyms {
                struct Page: Decodable {
                    struct Result: Decodable {
                        let gyms: [GymListing]
                        let hasMore: Bool
                    }
                    let searchGyms: Result
                }
                let result: Page = try await store.api.query("""
                    query FindGyms($input: SearchGymsInput!) {
                      searchGyms(input: $input) {
                        gyms {
                          id: uuid name description address hours website latitude longitude imageUrl
                          boardTypes boardSummaries { boardType angle } isFollowedByMe
                        }
                        hasMore
                      }
                    }
                    """, variables: ["input": ["query": term, "offset": locations.count, "limit": 20]])
                try Task.checkCancellation()
                locations += result.searchGyms.gyms
                hasMore = result.searchGyms.hasMore
            } else {
                struct Page: Decodable {
                    struct Result: Decodable {
                        struct Match: Decodable { let user: Member }
                        let results: [Match]
                        let hasMore: Bool
                    }
                    let searchUsers: Result
                }
                let result: Page = try await store.api.query("""
                    query FindClimbers($input: SearchUsersInput!) {
                      searchUsers(input: $input) {
                        results { user { id displayName avatarUrl followerCount followingCount isFollowedByMe } }
                        hasMore
                      }
                    }
                    """, variables: ["input": ["query": term, "offset": people.count, "limit": 20]])
                try Task.checkCancellation()
                people += result.searchUsers.results.map(\.user)
                hasMore = result.searchUsers.hasMore
            }
            failed = false
        } catch {
            if Task.isCancelled { return }
            failed = true
        }
        loading = false
    }
}

private struct GymListing: Identifiable, Decodable {
    struct Board: Decodable, Hashable {
        let boardType: String
        let angle: Int
    }
    let id, name: String
    let address, description, website, hours, imageUrl: String?
    let latitude, longitude: Double?
    let boardTypes: [String]
    let boardSummaries: [Board]
    let isFollowedByMe: Bool
}

private struct GymDetails: View {
    let gym: GymListing

    var body: some View {
        List {
            Section {
                if let image = gym.imageUrl, image.hasPrefix("https://") {
                    AsyncImage(url: URL(string: image)) { phase in
                        if let photo = phase.image {
                            photo.resizable().scaledToFill().frame(maxHeight: 200).clipped()
                                .accessibilityHidden(true)
                        }
                    }.listRowInsets(EdgeInsets())
                }
                Text(gym.name).font(.title2.bold())
                if let description = gym.description { Text(description) }
                FollowAction(id: gym.id, gym: true, following: gym.isFollowedByMe)
            }
            if !gym.boardSummaries.isEmpty {
                Section("Boards") {
                    ForEach(gym.boardSummaries, id: \.self) { board in
                        LabeledContent(board.boardType.capitalized, value: "\(board.angle)°")
                    }
                }
            }
            Section("Plan a visit") {
                if let latitude = gym.latitude, let longitude = gym.longitude {
                    let coordinate = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
                    Map(interactionModes: []) {
                        Marker(gym.name, coordinate: coordinate)
                    }
                    .frame(height: 174)
                    .listRowInsets(EdgeInsets())
                    Button("Open in Maps", systemImage: "map") {
                        let item = MKMapItem(location: CLLocation(latitude: latitude, longitude: longitude),
                                             address: nil)
                        item.name = gym.name
                        item.openInMaps()
                    }
                }
                if let address = gym.address { Text(address).textSelection(.enabled) }
                if let hours = gym.hours { Text(hours) }
                if let website = gym.website, let url = URL(string: website), url.scheme == "https" {
                    Link("Gym website", destination: url)
                }
            }
        }
        .navigationTitle("Gym")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct Member: Identifiable, Decodable {
    let id: String
    let displayName, avatarUrl: String?
    let followerCount, followingCount: Int
    let isFollowedByMe: Bool
    var name: String { displayName ?? String(localized: "Climber") }
}

struct ClimberProfile: View {
    @Environment(AppStore.self) private var store
    let userID: String
    @State private var result: Profile?
    @State private var failed = false

    private struct Profile: Decodable {
        struct Page: Decodable {
            struct Ascent: Identifiable, Decodable {
                let id, climbName, boardType, status: String
                let angle: Int
                let difficultyName: String?
            }
            let items: [Ascent]
        }
        let publicProfile: Member?
        let userAscentsFeed: Page
    }

    var body: some View {
        List {
            if let member = result?.publicProfile {
                Section {
                    HStack {
                        CommunityPhoto(url: member.avatarUrl, diameter: 62)
                        VStack(alignment: .leading) {
                            Text(member.name).font(.title2.bold())
                            Text("\(member.followerCount) followers · \(member.followingCount) following")
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    if member.id != store.userId {
                        FollowAction(id: member.id, gym: false, following: member.isFollowedByMe)
                    }
                }
                Section("Recent climbs") {
                    ForEach(result?.userAscentsFeed.items ?? []) { tick in
                        VStack(alignment: .leading) {
                            Text(tick.climbName).font(.headline)
                            Text([tick.boardType.capitalized, "\(tick.angle)°", tick.difficultyName,
                                  tick.status.capitalized].compactMap { $0 }.joined(separator: " · "))
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    if result?.userAscentsFeed.items.isEmpty == true { Text("No public climbs yet.") }
                }
            } else if failed {
                CommunityRetry { await load() }
            } else if result == nil {
                ProgressView("Loading climber…")
            } else {
                ContentUnavailableView("Profile unavailable", systemImage: "person.crop.circle")
            }
        }
        .navigationTitle("Climber")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
    }

    private func load() async {
        do {
            result = try await store.api.query("""
                query ClimberDetails($id: ID!) {
                  publicProfile(userId: $id) { id displayName avatarUrl followerCount followingCount isFollowedByMe }
                  userAscentsFeed(userId: $id, input: {limit: 20}) {
                    items { id: uuid climbName boardType status angle difficultyName }
                  }
                }
                """, variables: ["id": userID])
            failed = false
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }
}

private struct FollowAction: View {
    @Environment(AppStore.self) private var store
    let id: String
    let gym: Bool
    @State var following: Bool
    @State private var working = false
    @State private var requested = false
    @State private var failed = false

    var body: some View {
        Button {
            if store.userId == nil {
                store.showSettings = true
            } else {
                Task { await update() }
            }
        } label: {
            Label(requested ? "Requested" : following ? "Unfollow" : "Follow",
                  systemImage: requested ? "clock" : following ? "checkmark" : "plus")
        }
        .buttonStyle(.glass)
        .disabled(working || requested)
        .alert("Couldn’t update following", isPresented: $failed) {
            Button("OK") {}
        }
    }

    private func update() async {
        guard !working else { return }
        working = true
        defer { working = false }
        let field = (following ? "unfollow" : "follow") + (gym ? "Gym" : "User")
        let argument = gym ? "gymUuid" : "userId"
        struct Response: Decodable { let changed: Bool }
        do {
            let result: Response = try await store.api.query("""
                mutation UpdateFollowing($id: ID!) { changed: \(field)(input: { \(argument): $id }) }
                """, variables: ["id": id])
            if result.changed {
                following.toggle()
            } else if !gym && !following {
                requested = true
            } else {
                failed = true
            }
        } catch {
            failed = true
        }
    }
}
