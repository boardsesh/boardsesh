import SwiftUI

struct ClimbDetailView: View {
    @Environment(AppStore.self) private var store
    @State private var mirrored: Bool
    @State private var log = false
    @State private var connect = false
    @State private var editing = false
    private let original: Climb

    init(climb: Climb) {
        original = climb
        _mirrored = State(initialValue: climb.mirrored)
    }

    private var climb: Climb {
        var preview = original
        preview.mirrored = mirrored
        return preview
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(climb.name)
                    .font(.title.bold())
                    .accessibilityAddTraits(.isHeader)
                Text("\(climb.difficulty) · \(climb.setter)")
                    .foregroundStyle(.secondary)
                BoardPlayback(climb: climb, showLegend: true)
                if let notes = climb.notes, !notes.isEmpty {
                    Text(notes).textSelection(.enabled)
                }
                Divider()
                LabeledContent("Board", value: Catalog.title(for: climb.board))
                LabeledContent("Angle", value: "\(climb.board.angle)°")
                if climb.ascents > 0 {
                    LabeledContent("Ascents", value: climb.ascents.formatted())
                }
                if climb.stars > 0 {
                    LabeledContent("Stars", value: climb.stars.formatted(.number.precision(.fractionLength(1))))
                }
                NavigationLink {
                    ClimbHistoryView(climb: climb)
                } label: {
                    Label("Your history", systemImage: "clock.arrow.circlepath")
                }
                .frame(minHeight: 44)
                if climb.uuid.hasPrefix("local-") {
                    Button("Edit a copy", systemImage: "pencil") { editing = true }
                        .frame(minHeight: 44)
                } else {
                    NavigationLink {
                        ClimbCommunityView(climb: climb)
                    } label: {
                        Label("Beta videos and comments", systemImage: "bubble.left.and.bubble.right")
                    }
                    .frame(minHeight: 44)
                }
            }
            .frame(maxWidth: 600)
            .padding()
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(Catalog.title(for: climb.board))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                if BoardGeometry(board: climb.board).canMirror {
                    Toggle("Mirror climb", systemImage: "arrow.left.and.right.righttriangle.left.righttriangle.right", isOn: $mirrored)
                        .toggleStyle(.button)
                }
                Button("Connect board", systemImage: "antenna.radiowaves.left.and.right") { connect = true }
                Menu("More", systemImage: "ellipsis") {
                    ClimbActions(climb: climb)
                }
            }
        }
        .safeAreaBar(edge: .bottom) {
            GlassEffectContainer {
                HStack {
                    Button("Log a tick", systemImage: "checkmark") { log = true }
                        .buttonStyle(.glass)
                    if store.current?.id == climb.id {
                        Button("Replay", systemImage: "arrow.clockwise") { store.play(climb) }
                            .buttonStyle(.glassProminent)
                    } else {
                        Button("Play", systemImage: "play.fill") { store.play(climb) }
                            .buttonStyle(.glassProminent)
                    }
                }
                .controlSize(.large)
                .padding(.vertical, 8)
            }
        }
        .sheet(isPresented: $log) { LogTickView(climb: climb) }
        .sheet(isPresented: $connect) { BoardControlView(climb: climb) }
        .sheet(isPresented: $editing) { CreateClimbView(board: climb.board, copying: original) }
    }
}

struct BoardPlayback: View {
    let climb: Climb
    var showLegend = false
    @State private var index = 0
    @State private var running = false
    @State private var expanded = false
    @State private var interval = 3.0
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        let frames = BoardFrames.decode(climb.frames)
        let geometry = BoardGeometry(board: climb.board)
        let codes = frames.indices.contains(index) ? frames[index] : frames.first ?? [:]
        VStack(spacing: 12) {
            if geometry.holds.isEmpty || frames.isEmpty {
                ContentUnavailableView("No board diagram", systemImage: "square.dashed")
            } else {
                HoldMap(board: climb.board, geometry: geometry, codes: codes, mirrored: climb.mirrored, showArt: true)
                    .frame(maxWidth: 560, maxHeight: 520)
                    .containerRelativeFrame(.vertical) { height, _ in
                        min(520, max(200, height * 0.70))
                    }
                    .sheet(isPresented: $expanded) {
                        ExpandedWallView(board: climb.board, geometry: geometry, codes: codes, mirrored: climb.mirrored)
                    }
                Button("Enlarge board", systemImage: "arrow.up.left.and.arrow.down.right") {
                    running = false
                    expanded = true
                }
                .buttonStyle(.glass)
                if frames.count > 1 {
                    playbackControls(count: frames.count)
                }
                if showLegend {
                    HoldLegend(board: climb.board, geometry: geometry, codes: codes)
                }
            }
        }
        .frame(maxWidth: .infinity)
        .onChange(of: scenePhase) {
            if scenePhase != .active { running = false }
        }
        .onDisappear { running = false }
    }

    private func playbackControls(count: Int) -> some View {
        HStack {
            Button(running ? "Pause" : "Play frames", systemImage: running ? "pause.fill" : "play.fill") {
                if index == count - 1 { index = 0 }
                running.toggle()
            }
            .buttonStyle(.glass)
            .labelStyle(.iconOnly)
            Stepper("Frame \(index + 1) of \(count)", value: $index, in: 0...(count - 1))
            Menu {
                Picker("Seconds per frame", selection: $interval) {
                    ForEach([1.0, 2, 3, 5, 10], id: \.self) { seconds in
                        Text("\(Int(seconds)) seconds").tag(seconds)
                    }
                }
            } label: {
                Image(systemName: "timer")
            }
            .accessibilityLabel("Seconds per frame")
        }
        .task(id: running ? interval : 0) {
            while running && index + 1 < count {
                do { try await Task.sleep(for: .seconds(interval)) } catch { return }
                guard !Task.isCancelled, running, index + 1 < count else { break }
                index += 1
            }
            if !Task.isCancelled { running = false }
        }
    }
}
