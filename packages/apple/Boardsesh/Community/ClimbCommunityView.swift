import SwiftUI

struct ClimbCommunityView: View {
    @Environment(AppStore.self) private var store
    let climb: Climb
    var parent: DiscussionPost?
    @State private var videos: [BetaClip] = []
    @State private var posts: [DiscussionPost] = []
    @State private var more = false
    @State private var loading = false
    @State private var failed = false
    @State private var writing: DiscussionAction?
    @State private var reportStatus: String?

    var body: some View {
        List {
            if let parent {
                Section("Replying to") { DiscussionRow(post: parent) }
            } else {
                Section("Beta videos") {
                    ForEach(videos) { clip in
                        if let url = clip.url { VideoLink(clip: clip, url: url) }
                    }
                    if !loading && !failed && videos.isEmpty {
                        Label("No beta yet", systemImage: "video").foregroundStyle(.secondary)
                    }
                }
            }
            Section(parent == nil ? "Comments" : "Replies") {
                ForEach(posts) { post in
                    if !post.isDeleted || post.replyCount > 0 {
                        NavigationLink {
                            ClimbCommunityView(climb: climb, parent: post)
                        } label: {
                            DiscussionRow(post: post)
                        }
                    } else {
                        DiscussionRow(post: post)
                    }
                }
                if loading {
                    ProgressView("Loading…")
                } else if failed {
                    CommunityRetry { await load() }
                } else if more {
                    Button("Earlier comments") { Task { await load(append: true) } }
                } else if posts.isEmpty {
                    Text(parent == nil ? "Start the conversation." : "Be the first to reply.").foregroundStyle(.secondary)
                }
            }
        }
        .navigationTitle(parent == nil ? climb.name : String(localized: "Replies"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if store.userId == nil {
                Button("Sign in") { store.showSettings = true }
            } else {
                Button("Write a comment", systemImage: "square.and.pencil") { writing = .comment }
                    .disabled(loading)
                if parent == nil {
                    Menu("More", systemImage: "ellipsis") {
                        Button("Share beta", systemImage: "video.badge.plus") { writing = .video }
                        Button("Report climb", systemImage: "flag") { writing = .report }
                    }.disabled(loading)
                }
            }
        }
        .sheet(item: $writing) { action in
            DiscussionComposer(climb: climb, parentID: parent?.id, action: action) { status in
                reportStatus = status
                if status == nil { Task { await load() } }
            }
        }
        .alert("Climb report", isPresented: Binding(
            get: { reportStatus != nil }, set: { if !$0 { reportStatus = nil } }
        )) {
            Button("OK") {}
        } message: {
            if reportStatus == "already_reported" { Text("You’ve already reported this climb.") }
            else { Text("Your report is ready for community review.") }
        }
        .task { await load() }
        .refreshable { await load() }
    }

    private func load(append: Bool = false) async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        struct Response: Decodable {
            struct Page: Decodable {
                let comments: [DiscussionPost]
                let hasMore: Bool
            }
            let betaLinks: [BetaClip]?
            let comments: Page
        }
        var input: [String: Any] = ["entityType": "climb", "entityId": climb.uuid,
                                     "limit": 20, "offset": append ? posts.count : 0]
        input["parentCommentUuid"] = parent?.id
        let showVideos = parent == nil && !append
        do {
            let result: Response = try await store.api.query("""
                query ClimbDiscussion($board: String!, $uuid: String!, $input: CommentsInput!, $videos: Boolean!) {
                  betaLinks(boardType: $board, climbUuid: $uuid) @include(if: $videos) {
                    link foreignUsername angle thumbnail
                  }
                  comments(input: $input) {
                    comments { id: uuid body userDisplayName userAvatarUrl isDeleted replyCount createdAt }
                    hasMore
                  }
                }
                """, variables: ["board": climb.board.boardName, "uuid": climb.uuid,
                                 "input": input, "videos": showVideos])
            if let clips = result.betaLinks {
                var seen = Set<URL>()
                videos = clips.filter { clip in
                    guard let url = clip.url else { return false }
                    return seen.insert(url).inserted
                }
            }
            if !append { posts = [] }
            var seen = Set(posts.map(\.id))
            posts += result.comments.comments.filter { seen.insert($0.id).inserted }
            more = result.comments.hasMore
            failed = false
        } catch {
            failed = !Task.isCancelled
        }
    }
}

struct DiscussionPost: Identifiable, Decodable {
    let id, createdAt: String
    let body, userDisplayName, userAvatarUrl: String?
    let isDeleted: Bool
    let replyCount: Int
}

private struct DiscussionRow: View {
    let post: DiscussionPost

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if post.isDeleted {
                Text("Comment removed").foregroundStyle(.secondary)
            } else {
                HStack {
                    CommunityPhoto(url: post.userAvatarUrl, diameter: 30)
                    Text(post.userDisplayName ?? String(localized: "Climber")).font(.headline)
                    Spacer()
                    if let date = try? Date(post.createdAt, strategy: .iso8601.time(includingFractionalSeconds: true)) {
                        Text(date, style: .relative).foregroundStyle(.secondary).font(.caption)
                    }
                }
                if let body = post.body { Text(body).textSelection(.enabled) }
            }
            if post.replyCount > 0 {
                Label("\(post.replyCount) replies", systemImage: "bubble.left.and.bubble.right")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }.padding(.vertical, 5)
    }
}

struct BetaClip: Identifiable, Decodable {
    let link: String
    let foreignUsername, thumbnail: String?
    let angle: Int?
    var id: String { link }
    var url: URL? { Self.validated(link) }

    static func validated(_ link: String) -> URL? {
        guard var parts = URLComponents(string: link), parts.scheme == "https",
              let host = parts.host?.lowercased(), parts.user == nil, parts.password == nil,
              parts.port == nil else { return nil }
        if ["instagram.com", "www.instagram.com", "instagr.am", "www.instagr.am"].contains(host) {
            guard parts.path.range(of: "^/(p|reel|tv)/[A-Za-z0-9_-]+/?$", options: .regularExpression) != nil
            else { return nil }
            parts.query = nil
            parts.fragment = nil
        } else if host != "tiktok.com" && !host.hasSuffix(".tiktok.com") {
            return nil
        }
        return parts.url
    }
}

private struct VideoLink: View {
    let clip: BetaClip
    let url: URL

    var body: some View {
        Link(destination: url) {
            HStack {
                if let thumbnail = clip.thumbnail, thumbnail.hasPrefix("https://") {
                    AsyncImage(url: URL(string: thumbnail)) { phase in
                        if let image = phase.image { image.resizable().scaledToFill() }
                        else { Image(systemName: "video") }
                    }
                    .frame(width: 66, height: 88)
                    .clipShape(.rect(cornerRadius: 10))
                    .accessibilityHidden(true)
                }
                VStack(alignment: .leading) {
                    Text(clip.foreignUsername ?? String(localized: "Watch beta")).font(.headline)
                    if let angle = clip.angle { Text("\(angle)°").foregroundStyle(.secondary) }
                    Text(url.host ?? "").font(.caption)
                }
                Spacer()
                Image(systemName: "arrow.up.right.square")
            }
        }
    }
}
