import SwiftUI

struct AccountPrivacyView: View {
    private struct Settings: Decodable {
        let enabled: Bool
        let isPrivate: Bool
        let defaultSessionAudience: String
        let anonymousOnForeignBoards: Bool
    }
    private struct Reply: Decodable { let settings: Settings }
    private static let fields = "enabled isPrivate defaultSessionAudience anonymousOnForeignBoards"

    @Environment(AppStore.self) private var store
    let owner: String
    @State private var settings: Settings?
    @State private var busy = false
    @State private var failure: String?
    @State private var confirmingAccount = false
    @State private var confirmingSession = false

    var body: some View {
        Form {
            if let settings, settings.enabled {
                Section {
                    Toggle("Private account", isOn: Binding(get: { settings.isPrivate }, set: { makePrivate in
                        if makePrivate { setPrivate(true) } else { confirmingAccount = true }
                    }))
                } footer: {
                    Text("With a private account, you approve new followers.")
                }
                NavigationLink("Follow requests") { FollowRequestsView(owner: owner) }
                Picker("New sessions", selection: Binding(get: { settings.defaultSessionAudience }, set: { audience in
                    if settings.isPrivate && audience == "public" {
                        confirmingSession = true
                    } else {
                        update(["defaultSessionAudience": audience])
                    }
                })) {
                    Text("Everyone").tag("public")
                    Text("Followers").tag("followers")
                    Text("Invited climbers").tag("invite_only")
                    if settings.defaultSessionAudience == "only_me" { Text("Only me").tag("only_me") }
                    if settings.defaultSessionAudience == "unlisted" { Text("Anyone with the link").tag("unlisted") }
                }
                Toggle("Stay anonymous on other boards", isOn: Binding(
                    get: { settings.anonymousOnForeignBoards },
                    set: { enabled in
                        run("""
                            mutation Anonymous($enabled: Boolean!) {
                                settings: setAnonymousOnForeignBoards(enabled: $enabled) { \(Self.fields) }
                            }
                            """, ["enabled": enabled])
                    }
                ))
            } else if settings != nil {
                Text("Privacy controls aren’t available for this account.")
            }
            if busy { ProgressView() }
            if let failure {
                Text(failure).foregroundStyle(.red)
                Button("Reload settings") { load() }
            }
        }
        .navigationTitle("Privacy")
        .disabled(busy)
        .onAppear { load() }
        .confirmationDialog("Make your account public?", isPresented: $confirmingAccount, titleVisibility: .visible) {
            Button("Make public") { setPrivate(false) }
        } message: {
            if settings?.defaultSessionAudience == "followers" {
                Text("Everyone will be able to see your past activity and new sessions.")
            } else {
                Text("Everyone will be able to see your past activity.")
            }
        }
        .confirmationDialog("Make new sessions public?", isPresented: $confirmingSession, titleVisibility: .visible) {
            Button("Make public") { update(["defaultSessionAudience": "public"]) }
        } message: {
            Text("People who don’t follow you will be able to see new sessions.")
        }
    }

    private func setPrivate(_ privateAccount: Bool) {
        guard let settings else { return }
        var input: [String: Any] = ["isPrivate": privateAccount]
        if privateAccount && ["public", "unlisted"].contains(settings.defaultSessionAudience) {
            input["defaultSessionAudience"] = "followers"
        } else if !privateAccount && settings.defaultSessionAudience == "followers" {
            input["defaultSessionAudience"] = "public"
        }
        update(input)
    }

    private func update(_ input: [String: Any]) {
        run("""
            mutation Privacy($input: UpdatePrivacySettingsInput!) {
                settings: updatePrivacySettings(input: $input) { \(Self.fields) }
            }
            """, ["input": input])
    }

    private func load() {
        run("query Privacy { settings: privacySettings { \(Self.fields) } }", [:])
    }

    private func run(_ document: String, _ variables: [String: Any]) {
        guard !busy, store.userId == owner else { return }
        busy = true
        failure = nil
        Task {
            defer { busy = false }
            guard store.userId == owner else { return }
            do {
                let result: Reply = try await store.api.query(document, variables: variables)
                guard store.userId == owner else { return }
                settings = result.settings
            } catch {
                settings = nil
                failure = error.localizedDescription
            }
        }
    }
}
