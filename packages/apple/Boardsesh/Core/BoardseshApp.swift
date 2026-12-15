import SwiftUI

@main
struct BoardseshApp: App {
    @State private var invitation: Invitation?
    @State private var account = AccountSession()
    @State private var store: AppStore?
    @AppStorage("appearance") private var appearance = "system"

    var body: some Scene {
        WindowGroup {
            Group {
                if let store, store.userId == account.userID {
                    MainTabs(invitation: $invitation)
                        .environment(store)
                        .id(store.userId)
                } else {
                    ProgressView("Opening Boardsesh…")
                }
            }
            .onOpenURL { url in
                if let id = PartyLobby.sessionID(url.absoluteString) { invitation = Invitation(id: id) }
            }
            .preferredColorScheme(appearance == "dark" ? .dark : appearance == "light" ? .light : nil)
            .task {
                await account.restore()
                if store == nil { store = AppStore(account: account) }
            }
            .onChange(of: account.userID) {
                store?.wall.disconnect()
                store = AppStore(account: account)
            }
        }
    }
}

private enum Destination: Hashable { case home, climbs, record, library, profile }

private struct Invitation: Identifiable {
    let id: String
}

private struct MainTabs: View {
    @Environment(AppStore.self) private var store
    @State private var selected = Destination.climbs
    @State private var completedOnboarding = UserDefaults.standard.bool(forKey: "completedOnboarding")
    @State private var showQueue = false
    @State private var showBoard = false
    @Binding var invitation: Invitation?

    var body: some View {
        @Bindable var store = store
        TabView(selection: $selected) {
            Tab("Home", systemImage: "house", value: Destination.home) { CommunityView() }
            Tab("Climbs", systemImage: "mountain.2", value: Destination.climbs) { DiscoverView() }
            Tab("Record", systemImage: "record.circle", value: Destination.record) { RecordView() }
            Tab("Library", systemImage: "rectangle.stack", value: Destination.library) { LibraryView(isSheet: false) }
            Tab("You", systemImage: "person.crop.circle", value: Destination.profile) { YouView() }
        }
        .tabViewStyle(.sidebarAdaptable)
        .tabViewBottomAccessory {
            HStack {
                Button {
                    showQueue = true
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "list.bullet")
                        if let current = store.current {
                            Text(current.name).font(.headline).lineLimit(1)
                            Text(current.difficulty).font(.caption.bold()).foregroundStyle(.secondary)
                        } else {
                            Text("Queue").font(.headline)
                            Text(store.queue.count, format: .number).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                    }
                    .contentShape(Rectangle())
                }
                .accessibilityHint("Open the queue")
                if store.recording != nil {
                    Button("Session", systemImage: "record.circle.fill") { selected = .record }
                        .foregroundStyle(.red)
                }
                Button("Board connection", systemImage: store.wall.connected ? "lightbulb.fill" : "lightbulb") {
                    showBoard = true
                }
                .frame(minWidth: 44, minHeight: 44)
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.plain)
            .padding(.horizontal)
        }
        .playlistPresenter()
        .sheet(isPresented: Binding(
            get: { !completedOnboarding && store.userId == nil && invitation == nil },
            set: { presented in
                if !presented {
                    completedOnboarding = true
                    UserDefaults.standard.set(true, forKey: "completedOnboarding")
                }
            }
        )) { OnboardingView() }
        .sheet(isPresented: $showQueue) { QueueView() }
        .sheet(isPresented: $showBoard) { BoardControlView(climb: store.current) }
        .sheet(isPresented: $store.showSettings) { SettingsView() }
        .sheet(item: $invitation) { invite in
            NavigationStack {
                PartyInviteView(sessionID: invite.id)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Close", systemImage: "xmark") { invitation = nil }
                        }
                    }
            }
        }
        .alert("Logbook storage", isPresented: Binding(
            get: { store.storageError != nil }, set: { if !$0 { store.storageError = nil } }
        )) { Button("OK") {} } message: { Text(store.storageError ?? "") }
    }
}
