import SwiftUI

enum DiscussionAction: String, Identifiable {
    case comment, video, report
    var id: Self { self }

    var title: LocalizedStringKey {
        switch self {
        case .comment: "Comment"
        case .video: "Share beta"
        case .report: "Report climb"
        }
    }
}

struct DiscussionComposer: View {
    let climb: Climb
    let parentID: String?
    let action: DiscussionAction
    let completion: (String?) -> Void
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var kind = "hide"
    @State private var selectedGrade = ""
    @State private var grades: [String] = []
    @State private var audience = ""
    @State private var settings: Privacy?
    @State private var busy = false
    @State private var loadFailed = false
    @State private var submitError: String?

    private struct Privacy: Decodable {
        let enabled, isPrivate: Bool
        let privacyRevision: Int
    }

    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var canSubmit: Bool {
        guard !busy, !trimmed.isEmpty else { return false }
        switch action {
        case .comment:
            return settings != nil && trimmed.utf16.count <= 2000
        case .video:
            return settings != nil && trimmed.utf16.count <= 500 && BetaClip.validated(trimmed) != nil
        case .report:
            return (10...500).contains(trimmed.utf16.count) && (kind == "hide" || !selectedGrade.isEmpty)
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(climb.name).font(.headline)
                    LabeledContent(Catalog.title(for: climb.board), value: "\(climb.board.angle)°")
                }
                switch action {
                case .comment:
                    Section {
                        TextField(parentID == nil ? "Write a comment" : "Write a reply", text: $text, axis: .vertical)
                            .lineLimit(4...12)
                    } footer: {
                        Text("\(trimmed.utf16.count) / 2,000")
                    }
                case .video:
                    Section("Instagram or TikTok") {
                        TextField("Paste the video link", text: $text)
                            .keyboardType(.URL)
                            .autocorrectionDisabled()
                            .textInputAutocapitalization(.never)
                        if let url = BetaClip.validated(trimmed) {
                            Link("Check video", destination: url)
                        } else if !trimmed.isEmpty {
                            Text("Enter an Instagram or TikTok video URL.").foregroundStyle(.secondary)
                        }
                    }
                case .report:
                    Section {
                        Picker("Change", selection: $kind) {
                            Text("Hide climb").tag("hide")
                            Text("Correct grade").tag("grade")
                        }
                        if kind == "grade" {
                            Picker("Proposed grade", selection: $selectedGrade) {
                                Text("Choose a grade").tag("")
                                ForEach(grades, id: \.self) { Text($0).tag($0) }
                            }
                        }
                        TextField("What should the community know?", text: $text, axis: .vertical)
                            .lineLimit(3...10)
                    } footer: {
                        Text("Give a reason in 10–500 characters. Your reason and vote will appear on the proposal.")
                    }
                }
                if action != .report, let settings {
                    if settings.enabled {
                        Picker("Who can see this?", selection: $audience) {
                            Text("Everyone").tag("public")
                            Text("Followers").tag("followers")
                            Text("Only me").tag("only_me")
                        }
                    } else {
                        Text("Your contribution may be visible to everyone.").foregroundStyle(.secondary)
                    }
                }
                if loadFailed {
                    Button("Try loading again") { Task { await load() } }
                }
                if let submitError { Text(submitError).foregroundStyle(.red) }
            }
            .disabled(busy)
            .navigationTitle(action.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(busy)
                }
                ToolbarItem(placement: .confirmationAction) {
                    if busy {
                        ProgressView()
                    } else {
                        Button(action == .report ? "Report" : "Post") {
                            Task { await publish() }
                        }.disabled(!canSubmit)
                    }
                }
            }
        }
        .interactiveDismissDisabled(busy)
        .task { await load() }
    }

    private func load() async {
        do {
            if action == .report {
                struct Response: Decodable {
                    struct Grade: Decodable { let name: String }
                    let grades: [Grade]
                }
                let result: Response = try await store.api.query("""
                    query ReportGrades($board: String!) { grades(boardName: $board) { name } }
                    """, variables: ["board": climb.board.boardName])
                grades = result.grades.map(\.name)
            } else {
                struct Response: Decodable { let privacySettings: Privacy }
                let result: Response = try await store.api.query("""
                    query PublicationAudience { privacySettings { enabled isPrivate privacyRevision } }
                    """)
                settings = result.privacySettings
                audience = result.privacySettings.isPrivate ? "followers" : "public"
            }
            loadFailed = false
        } catch {
            loadFailed = !Task.isCancelled
        }
    }

    private func publish() async {
        guard canSubmit else { return }
        busy = true
        defer { busy = false }
        var input: [String: Any] = [:]
        if let settings, settings.enabled {
            input["privacy"] = ["audience": audience, "privacyRevision": settings.privacyRevision]
        }
        if action != .comment {
            input["boardType"] = climb.board.boardName
            input["climbUuid"] = climb.uuid
            input["angle"] = climb.board.angle
        }
        do {
            var status: String?
            switch action {
            case .comment:
                struct Response: Decodable {
                    struct Comment: Decodable { let uuid: String }
                    let addComment: Comment
                }
                input["entityType"] = "climb"
                input["entityId"] = climb.uuid
                input["body"] = trimmed
                input["parentCommentUuid"] = parentID
                let _: Response = try await store.api.query("""
                    mutation PostComment($input: AddCommentInput!) { addComment(input: $input) { uuid } }
                    """, variables: ["input": input])
            case .video:
                struct Response: Decodable { let attachBetaLink: Bool }
                input["link"] = BetaClip.validated(trimmed)?.absoluteString
                let result: Response = try await store.api.query("""
                    mutation ShareBeta($input: AttachBetaLinkInput!) { attachBetaLink(input: $input) }
                    """, variables: ["input": input])
                guard result.attachBetaLink else { throw URLError(.badServerResponse) }
            case .report:
                struct Response: Decodable {
                    struct Outcome: Decodable { let status: String }
                    let reportClimb: Outcome
                }
                input["kind"] = kind
                input["reason"] = trimmed
                if kind == "grade" { input["proposedGrade"] = selectedGrade }
                let result: Response = try await store.api.query("""
                    mutation ReportClimb($input: ReportClimbInput!) { reportClimb(input: $input) { status } }
                    """, variables: ["input": input])
                status = result.reportClimb.status
            }
            completion(status)
            dismiss()
        } catch {
            submitError = error.localizedDescription
        }
    }
}
