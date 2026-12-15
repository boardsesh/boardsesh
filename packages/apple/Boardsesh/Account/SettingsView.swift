import SwiftUI

struct SettingsView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @AppStorage("appearance") private var appearance = "system"
    @State private var profile: AccountProfile?
    @State private var failure: String?
    @State private var boardSetup = false
    @State private var connection = false
    @State private var replay = false
    @State private var confirmingSignOut = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Account") {
                    if store.account.restoreFailed {
                        Text("Unlock this device to restore your account.")
                        Button("Try again") { Task { await store.account.restore() } }
                    } else if let owner = store.userId {
                        if let profile, profile.id == owner {
                            NavigationLink {
                                EditProfileView(profile: profile) { self.profile = $0 }
                            } label: {
                                Label {
                                    VStack(alignment: .leading) {
                                        Text(profile.displayName ?? "Edit profile").font(.headline)
                                        if let email = profile.email {
                                            Text(email).font(.subheadline).foregroundStyle(.secondary).privacySensitive()
                                        }
                                    }
                                } icon: {
                                    Image(systemName: "person.crop.circle").font(.title)
                                }
                            }
                        } else if failure == nil {
                            ProgressView("Loading profile")
                        }
                        NavigationLink {
                            AccountPrivacyView(owner: owner)
                        } label: {
                            Label("Privacy", systemImage: "lock")
                        }
                        NavigationLink {
                            ConnectedAppsView(owner: owner)
                        } label: {
                            Label("Connected apps", systemImage: "link")
                        }
                        NavigationLink {
                            AccountExportView(owner: owner, boardName: store.board.boardName)
                        } label: {
                            Label("Export climbing data", systemImage: "square.and.arrow.down")
                        }
                        Link(destination: URL(string: "https://www.boardsesh.com/settings")!) {
                            Label("Manage sign-in methods online", systemImage: "key")
                        }
                        Link(destination: URL(string: "https://app.boardsesh.com/settings/delete-account")!) {
                            Label("Account deletion options online", systemImage: "arrow.up.right.square")
                        }
                    } else {
                        NavigationLink {
                            SignInView()
                        } label: {
                            Label("Sign in or create an account", systemImage: "person.crop.circle.badge.plus")
                        }
                    }
                    if let failure {
                        Text(failure).foregroundStyle(.red)
                        Button("Try again") { Task { await loadProfile() } }
                    }
                }
                Section("Climbing") {
                    Button { boardSetup = true } label: {
                        LabeledContent {
                            Text("\(Catalog.title(for: store.board)) · \(store.board.angle)°")
                        } label: {
                            Label("Board", systemImage: "square.grid.3x3")
                        }
                    }
                    Button { connection = true } label: {
                        Label("Board connection", systemImage: "antenna.radiowaves.left.and.right")
                    }
                    NavigationLink {
                        TrainingView(owner: store.userId.map { "account-" + $0 } ?? "guest")
                    } label: {
                        Label("Interval timer", systemImage: "timer")
                    }
                }
                Section("Display") {
                    Picker(selection: $appearance) {
                        Text("System").tag("system")
                        Text("Light").tag("light")
                        Text("Dark").tag("dark")
                    } label: {
                        Label("Appearance", systemImage: "circle.lefthalf.filled")
                    }
                }
                Section("Help and about") {
                    Button { replay = true } label: {
                        Label("Replay welcome", systemImage: "arrow.counterclockwise")
                    }
                    Link(destination: URL(string: "https://docs.boardsesh.com/en/help/account")!) {
                        Label("Account help", systemImage: "questionmark.circle")
                    }
                    Link("Privacy policy", destination: URL(string: "https://www.boardsesh.com/privacy")!)
                    Link("Legal", destination: URL(string: "https://www.boardsesh.com/legal")!)
                    if let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String {
                        LabeledContent("Version", value: version)
                    }
                }
                if store.userId != nil {
                    Section {
                        Button("Sign out", role: .destructive) { confirmingSignOut = true }
                            .confirmationDialog("Sign out on this device?", isPresented: $confirmingSignOut,
                                                titleVisibility: .visible) {
                                Button("Sign out", role: .destructive) {
                                    do {
                                        try store.account.signOut()
                                        dismiss()
                                    } catch {
                                        failure = error.localizedDescription
                                    }
                                }
                            }
                    }
                }
            }
            .navigationTitle("Settings")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .sheet(isPresented: $boardSetup) { BoardSetupSheet(current: store.board) }
            .sheet(isPresented: $connection) { BoardControlView() }
            .sheet(isPresented: $replay) { OnboardingView() }
            .task(id: store.userId) { await loadProfile() }
        }
    }

    private func loadProfile() async {
        failure = nil
        profile = nil
        guard let owner = store.userId else { return }
        do {
            struct Reply: Decodable { let profile: AccountProfile? }
            let response: Reply = try await store.api.query("query GetProfile { profile { id displayName email } }")
            guard owner == store.userId, !Task.isCancelled else { return }
            guard let received = response.profile, received.id == owner else { throw AccountError.invalidReply }
            profile = received
            try store.account.updateName(received.displayName, userID: owner)
        } catch {
            guard owner == store.userId, !Task.isCancelled else { return }
            failure = error.localizedDescription
        }
    }
}

private struct AccountProfile: Decodable {
    let id: String
    let displayName: String?
    let email: String?
}

private struct EditProfileView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let profile: AccountProfile
    let updated: (AccountProfile) -> Void
    @State private var name = ""
    @State private var saving = false
    @State private var failure: String?

    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        Form {
            Section("Display name") {
                TextField("Name", text: $name).textContentType(.name)
                if trimmed.utf16.count > 100 { Text("Use up to 100 characters.").foregroundStyle(.red) }
                if let failure { Text(failure).foregroundStyle(.red) }
            }
            if let email = profile.email {
                LabeledContent("Email", value: email).privacySensitive()
            }
            if saving { ProgressView("Saving") }
        }
        .onAppear { name = profile.displayName ?? "" }
        .navigationTitle("Edit profile")
        .navigationBarTitleDisplayMode(.inline)
        .disabled(saving)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") { Task { await save() } }
                    .disabled(saving || trimmed.isEmpty || trimmed.utf16.count > 100 || trimmed == profile.displayName)
            }
        }
    }

    private func save() async {
        guard store.userId == profile.id else { return }
        saving = true
        defer { saving = false }
        do {
            struct Reply: Decodable { let updateProfile: AccountProfile }
            let reply: Reply = try await store.api.query("""
                mutation UpdateProfile($input: UpdateProfileInput!) {
                    updateProfile(input: $input) { id displayName email }
                }
                """, variables: ["input": ["displayName": trimmed]])
            guard reply.updateProfile.id == profile.id, store.userId == profile.id else { return }
            updated(reply.updateProfile)
            try store.account.updateName(reply.updateProfile.displayName, userID: profile.id)
            dismiss()
        } catch {
            failure = error.localizedDescription
        }
    }
}
