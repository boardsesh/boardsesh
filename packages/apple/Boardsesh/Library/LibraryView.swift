import SwiftUI

struct DevicePlaylist: Codable, Identifiable {
    var id = UUID()
    var name: String
    var climbs: [Climb]
}

struct LibraryView: View {
    @Environment(AppStore.self) private var store

    var isSheet = true

    var body: some View {
        LibraryContent(isSheet: isSheet, owner: store.userId.map { "account-" + $0 } ?? "guest", adding: nil)
            .id(store.userId)
            .playlistPresenter()
    }
}

struct AddToPlaylistView: View {
    @Environment(AppStore.self) private var store
    let climb: Climb

    var body: some View {
        LibraryContent(isSheet: true, owner: store.userId.map { "account-" + $0 } ?? "guest", adding: climb)
            .id(store.userId)
            .presentationDetents([.medium, .large])
    }
}

private struct LibraryContent: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let isSheet: Bool
    @State private var naming = false
    @State private var name = ""
    @State private var pendingRemoval: DevicePlaylist?
    let owner: String
    let adding: Climb?

    private var playlists: [DevicePlaylist] {
        get { store.playlists }
        nonmutating set { store.playlists = newValue }
    }

    var body: some View {
        NavigationStack {
            List {
                if let adding {
                    ClimbRow(climb: adding)
                } else {
                    saved
                }

                Section("Playlists on this device") {
                    Button {
                        name = ""
                        naming = true
                    } label: {
                        Label("New playlist", systemImage: "plus.circle.fill")
                    }
                    ForEach(playlists) { playlist in
                        if let adding {
                            addButton(adding, to: playlist)
                        } else {
                            NavigationLink {
                                DevicePlaylistView(playlist: binding(for: playlist), owner: owner)
                            } label: {
                                Label(playlist.name, systemImage: "music.note.list")
                                    .badge(playlist.climbs.count)
                            }
                            .swipeActions {
                                Button("Delete", systemImage: "trash", role: .destructive) {
                                    pendingRemoval = playlist
                                }
                            }
                        }
                    }
                }
                if store.userId != nil {
                    AccountPlaylists(adding: adding, close: { dismiss() })
                }
            }
            .navigationTitle(adding == nil ? "Library" : "Add to playlist")
            .toolbar {
                if isSheet {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(role: .close) { dismiss() }
                    }
                }
            }
            .alert("New playlist", isPresented: $naming) {
                TextField("Playlist name", text: $name)
                Button("Cancel", role: .cancel) {}
                Button("Create") {
                    playlists.insert(DevicePlaylist(name: trimmed, climbs: adding.map { [$0] } ?? []), at: 0)
                    if adding != nil { dismiss() }
                }
                .disabled(trimmed.isEmpty)
            }
            .confirmationDialog("Delete playlist?", isPresented: Binding(
                get: { pendingRemoval != nil },
                set: { if !$0 { pendingRemoval = nil } }
            ), presenting: pendingRemoval) { playlist in
                Button("Delete \(playlist.name)", role: .destructive) {
                    playlists.removeAll { $0.id == playlist.id }
                }
            }
        }
    }

    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var saved: some View {
        Section("On this device") {
            NavigationLink {
                LibraryClimbs(title: "Favorites", climbs: store.favorites)
            } label: {
                Label("Favorites", systemImage: "heart.fill").badge(store.favorites.count)
            }
            NavigationLink {
                LibraryClimbs(title: "My climbs", climbs: store.creations)
            } label: {
                Label("My climbs", systemImage: "hand.draw.fill").badge(store.creations.count)
            }
            NavigationLink {
                QueueWorkoutView(owner: owner)
            } label: {
                Label("Reps and sets", systemImage: "repeat")
            }
            NavigationLink {
                TrainingView(owner: owner)
            } label: {
                Label("Interval workouts", systemImage: "timer")
            }
        }
    }

    private func binding(for playlist: DevicePlaylist) -> Binding<DevicePlaylist> {
        Binding {
            playlists.first { $0.id == playlist.id } ?? playlist
        } set: { changed in
            guard let index = playlists.firstIndex(where: { $0.id == changed.id }) else { return }
            playlists[index] = changed
        }
    }

    private func addButton(_ climb: Climb, to playlist: DevicePlaylist) -> some View {
        let contains = playlist.climbs.contains { $0.id == climb.id }
        return Button {
            binding(for: playlist).wrappedValue.climbs.append(climb)
            dismiss()
        } label: {
            Label(playlist.name, systemImage: contains ? "checkmark.circle.fill" : "plus")
        }
        .disabled(contains)
    }
}

private struct DevicePlaylistView: View {
    @Environment(AppStore.self) private var store
    @Binding var playlist: DevicePlaylist
    let owner: String

    var body: some View {
        List {
            Section {
                NavigationLink {
                    TrainingView(owner: owner)
                } label: {
                    Label("Interval workouts", systemImage: "timer")
                }
                Button("Queue all", systemImage: "text.line.first.and.arrowtriangle.forward") {
                    store.enqueue(contentsOf: playlist.climbs)
                }
                .disabled(playlist.climbs.isEmpty)
            }
            Section("Climbs") {
                if playlist.climbs.isEmpty {
                    Text("Open a climb and choose Add to playlist.")
                        .foregroundStyle(.secondary)
                }
                ForEach(playlist.climbs) { climb in
                    LibraryClimbLink(climb: climb)
                }
                .onDelete { playlist.climbs.remove(atOffsets: $0) }
                .onMove { playlist.climbs.move(fromOffsets: $0, toOffset: $1) }
            }
            if !available.isEmpty {
                Section("Add from queue and favorites") {
                    ForEach(available) { climb in
                        Button {
                            playlist.climbs.append(climb)
                        } label: {
                            HStack {
                                ClimbRow(climb: climb)
                                Spacer()
                                Image(systemName: "plus.circle")
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle(playlist.name)
        .toolbar { EditButton() }
    }

    private var available: [Climb] {
        var seen = Set(playlist.climbs.map(\.id))
        return (store.queue + store.favorites).filter { seen.insert($0.id).inserted }
    }
}

private struct LibraryClimbs: View {
    let title: String
    let climbs: [Climb]
    var body: some View {
        List(climbs) { climb in LibraryClimbLink(climb: climb) }
            .navigationTitle(title)
            .overlay {
                if climbs.isEmpty {
                    ContentUnavailableView("No climbs yet", systemImage: "figure.climbing")
                }
            }
    }
}

struct LibraryClimbLink: View {
    let climb: Climb

    var body: some View {
        NavigationLink {
            ClimbDetailView(climb: climb)
        } label: {
            ClimbRow(climb: climb)
        }
        .contextMenu { ClimbActions(climb: climb) }
    }
}
