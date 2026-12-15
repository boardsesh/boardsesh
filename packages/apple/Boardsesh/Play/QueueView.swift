import SwiftUI

struct QueueView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var create = false
    @State private var connect = false
    @State private var clear = false
    @State private var log: Climb?
    @State private var detail: Climb?
    var isSheet = true

    private var index: Int? {
        guard let current = store.current else { return nil }
        return store.queue.firstIndex { $0.id == current.id }
    }

    private func step(_ offset: Int) {
        guard let index, store.queue.indices.contains(index + offset) else { return }
        store.play(store.queue[index + offset])
    }

    private func remove(_ offsets: IndexSet) {
        var remaining = store.queue
        remaining.remove(atOffsets: offsets)
        store.queue = remaining
        if let current = store.current, !remaining.contains(where: { $0.id == current.id }) {
            store.current = nil
        }
    }

    var body: some View {
        NavigationStack {
            List {
                if let current = store.current {
                    Section {
                        currentPlayer(current)
                            .id(current.id)
                            .listRowInsets(EdgeInsets())
                            .listRowBackground(Color.clear)
                    }
                }

                if !store.queue.isEmpty {
                    Section("Order") {
                        ForEach(store.queue) { climb in
                            Button {
                                store.play(climb)
                            } label: {
                                HStack {
                                    ClimbRow(climb: climb)
                                    Spacer()
                                    if store.current?.id == climb.id {
                                        Image(systemName: "play.fill")
                                            .foregroundStyle(.tint)
                                            .accessibilityLabel("Now playing")
                                    }
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .contextMenu {
                                Button("Climb details", systemImage: "info.circle") { detail = climb }
                                Button("Log a tick", systemImage: "checkmark") { log = climb }
                                ClimbActions(climb: climb)
                            }
                        }
                        .onDelete(perform: remove)
                        .onMove { from, to in store.queue.move(fromOffsets: from, toOffset: to) }
                    }
                }
            }
            .overlay {
                if store.queue.isEmpty {
                    ContentUnavailableView {
                        Label("Your queue is empty", systemImage: "text.line.first.and.arrowtriangle.forward")
                    } description: {
                        Text("Play a climb or set one on your board.")
                    } actions: {
                        Button("Create a climb") { create = true }.buttonStyle(.glassProminent)
                    }
                }
            }
            .navigationTitle("Queue")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { queueToolbar }
            .confirmationDialog("Clear this queue?", isPresented: $clear, titleVisibility: .visible) {
                Button("Clear queue", role: .destructive) {
                    store.current = nil
                    store.queue = []
                }
            }
            .navigationDestination(item: $detail) { ClimbDetailView(climb: $0) }
            .sheet(isPresented: $create) { CreateClimbView(board: store.board) }
            .sheet(isPresented: $connect) { BoardControlView(climb: store.current) }
            .sheet(item: $log) { LogTickView(climb: $0) }
        }
        .playlistPresenter()
    }

    @ToolbarContentBuilder private var queueToolbar: some ToolbarContent {
        if isSheet {
            ToolbarItem(placement: .cancellationAction) {
                Button("Close", systemImage: "xmark") { dismiss() }
            }
        }
        ToolbarItemGroup(placement: .topBarTrailing) {
            Button("Connect board", systemImage: "antenna.radiowaves.left.and.right") { connect = true }
            Button("Create a climb", systemImage: "plus") { create = true }
            if !store.queue.isEmpty {
                EditButton()
                Menu("Queue options", systemImage: "ellipsis") {
                    Button("Shuffle", systemImage: "shuffle") { store.queue.shuffle() }
                        .disabled(store.queue.count < 2)
                    Button("Clear queue", systemImage: "trash", role: .destructive) { clear = true }
                }
            }
        }
    }

    private func currentPlayer(_ climb: Climb) -> some View {
        VStack(spacing: 14) {
            Button {
                detail = climb
            } label: {
                HStack {
                    ClimbRow(climb: climb)
                    Spacer()
                    Image(systemName: "chevron.forward").foregroundStyle(.secondary)
                }
            }
            .buttonStyle(.plain)

            BoardPlayback(climb: climb)
                .accessibilityAdjustableAction { direction in
                    switch direction {
                    case .increment: step(1)
                    case .decrement: step(-1)
                    @unknown default: break
                    }
                }
            GlassEffectContainer {
                HStack {
                    Button("Previous climb", systemImage: "backward.fill") { step(-1) }
                        .labelStyle(.iconOnly)
                        .buttonStyle(.glass)
                        .disabled((index ?? 0) == 0)
                    Button("Log a tick", systemImage: "checkmark") { log = climb }
                        .buttonStyle(.glassProminent)
                    Button("Next climb", systemImage: "forward.fill") { step(1) }
                        .labelStyle(.iconOnly)
                        .buttonStyle(.glass)
                        .disabled((index ?? store.queue.count) >= store.queue.count - 1)
                }
                .controlSize(.large)
            }
            if let index {
                Text("\(index + 1) of \(store.queue.count)")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 8)
    }
}
