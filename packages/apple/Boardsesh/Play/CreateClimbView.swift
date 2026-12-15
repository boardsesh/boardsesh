import SwiftUI

struct CreateClimbView: View {
    let board: BoardConfig
    private let geometry: BoardGeometry
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var codes: [Int: Int] = [:]
    @State private var undo: [[Int: Int]] = []
    @State private var brush = BoardRole.start
    @State private var name = ""
    @State private var notes = ""
    @State private var listing = false
    @State private var expanded = false
    @State private var publish = false
    @State private var discard = false
    @State private var saving = false
    @State private var error: String?
    @State private var identifier = UUID().uuidString.replacingOccurrences(of: "-", with: "")

    init(board: BoardConfig, copying climb: Climb? = nil) {
        self.board = board
        geometry = BoardGeometry(board: board)
        if let climb {
            _codes = State(initialValue: BoardFrames.decode(climb.frames).first ?? [:])
            _name = State(initialValue: climb.name)
            _notes = State(initialValue: climb.notes ?? "")
        }
    }

    private var changed: Bool { !codes.isEmpty || !name.isEmpty || !notes.isEmpty }
    private var title: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var moon: Bool { board.boardName == "moonboard" }
    private var roles: [BoardRole] { BoardRole.allCases.filter { !moon || $0 != .foot } }

    private var ready: Bool {
        !title.isEmpty && title.utf16.count <= 200 && notes.utf16.count <= 2000 &&
        codes.values.contains(BoardRole.start.code(on: board)) &&
        codes.values.contains(BoardRole.finish.code(on: board))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("\(Catalog.title(for: board)) · \(board.angle)°")
                        .font(.headline)
                    if geometry.holds.isEmpty {
                        ContentUnavailableView("No holds available", systemImage: "square.dashed")
                    } else {
                        diagram
                        TextField("Name your climb", text: $name)
                            .textFieldStyle(.roundedBorder)
                        TextField("Notes", text: $notes, axis: .vertical)
                            .lineLimit(2...8)
                            .textFieldStyle(.roundedBorder)
                        if title.utf16.count > 200 || notes.utf16.count > 2000 {
                            Text("Use up to 200 characters for the name and 2,000 for notes.")
                                .foregroundStyle(.red)
                        }
                        Text("Give your climb a name, a start and a finish. Save adds it to My climbs and the queue on this device.")
                            .foregroundStyle(.secondary)
                            .font(.subheadline)
                        if store.userId != nil {
                            Button("Publish to Boardsesh", systemImage: "globe") { publish = true }
                                .buttonStyle(.glass)
                                .disabled(!ready)
                        }
                    }
                }
                .frame(maxWidth: 600)
                .padding()
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("Create a climb")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        if changed { discard = true } else { dismiss() }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button("Save") { finish(uuid: "local-" + identifier) }.disabled(!ready)
                    }
                }
            }
            .disabled(saving)
            .sheet(isPresented: $listing) { holdList }
            .sheet(isPresented: $expanded) {
                ExpandedWallView(board: board, geometry: geometry, codes: codes, onChange: update)
            }
            .confirmationDialog("Discard this climb?", isPresented: $discard, titleVisibility: .visible) {
                Button("Discard", role: .destructive) { dismiss() }
            }
            .confirmationDialog("Publish this climb and its notes for everyone?", isPresented: $publish, titleVisibility: .visible) {
                Button("Publish") { Task { await publishClimb() } }
            }
            .alert("Couldn’t publish", isPresented: Binding(
                get: { error != nil }, set: { if !$0 { error = nil } }
            )) { Button("OK") {} } message: { Text(error ?? "") }
        }
        .interactiveDismissDisabled(changed || saving)
    }

    private var diagram: some View {
        VStack(spacing: 14) {
            HoldMap(board: board, geometry: geometry, codes: codes, showArt: true) { hold in
                let code = brush.code(on: board)
                update(hold, code: codes[hold.id] == code ? nil : code)
            }
            .frame(maxHeight: 550)
            .accessibilityHidden(true)

            Picker("Role", selection: $brush) {
                ForEach(roles) { role in
                    Label(role.name, systemImage: role.symbol).tag(role)
                }
            }
            .pickerStyle(.segmented)
            Text("Tap a hold to mark it. Tap again to remove it.")
                .font(.footnote)
                .foregroundStyle(.secondary)
            GlassEffectContainer {
                HStack {
                    Button("Undo", systemImage: "arrow.uturn.backward") {
                        if let last = undo.popLast() { codes = last }
                    }
                    .disabled(undo.isEmpty)
                    Button("Choose holds", systemImage: "list.bullet") { listing = true }
                    Button("Enlarge board", systemImage: "arrow.up.left.and.arrow.down.right") { expanded = true }
                        .labelStyle(.iconOnly)
                }
                .buttonStyle(.glass)
            }
            HoldLegend(board: board, geometry: geometry, codes: codes)
        }
    }

    private var holdList: some View {
        NavigationStack {
            List(geometry.holds.sorted { ($0.y == $1.y) ? $0.x < $1.x : $0.y > $1.y }) { hold in
                Picker(selection: Binding(
                    get: { codes[hold.id] ?? 0 },
                    set: { update(hold, code: $0 == 0 ? nil : $0) }
                )) {
                    Text("Off").tag(0)
                    ForEach(roles) { role in
                        Text(role.name).tag(role.code(on: board))
                    }
                } label: {
                    if moon {
                        Text(hold.moonCoordinate)
                    } else {
                        VStack(alignment: .leading) {
                            Text("Hold \(hold.id)")
                            Text("\(Int(hold.x * 100))% across, \(Int((1 - hold.y) * 100))% up")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .navigationTitle("Choose holds")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { listing = false } }
            }
        }
    }

    private func update(_ hold: BoardHold, code: Int?) {
        if undo.count >= 100 { undo.removeFirst() }
        undo.append(codes)
        codes[hold.id] = code
    }

    private func finish(uuid: String) {
        let climb = Climb(
            uuid: uuid, name: title, setter: store.userName ?? String(localized: "You"),
            difficulty: String(localized: "Ungraded"), frames: BoardFrames.encode(codes), board: board,
            notes: notes
        )
        if !store.creations.contains(where: { $0.id == climb.id }) {
            store.creations.insert(climb, at: 0)
        }
        store.enqueue(climb)
        dismiss()
    }

    private func publishClimb() async {
        guard ready, !saving, store.userId != nil else { return }
        saving = true
        defer { saving = false }
        var input: [String: Any] = [
            "name": title, "description": notes, "isDraft": false, "boardType": board.boardName,
            "layoutId": board.layoutId, "angle": board.angle
        ]
        let mutation: String
        if moon {
            var holds: [String: [String]] = [:]
            for (key, role) in [("start", BoardRole.start), ("hand", .hand), ("finish", .finish)] {
                holds[key] = geometry.holds.filter { codes[$0.id] == role.code(on: board) }.map(\.moonCoordinate)
            }
            input["holds"] = holds
            mutation = "mutation Save($input: SaveMoonBoardClimbInput!) { saved: saveMoonBoardClimb(input: $input) { uuid } }"
        } else {
            input["uuid"] = identifier
            input["frames"] = BoardFrames.encode(codes)
            input["framesCount"] = 1
            input["sizeId"] = board.sizeId
            mutation = "mutation Save($input: SaveClimbInput!) { saved: saveClimb(input: $input) { uuid } }"
        }
        do {
            let result: PublishedClimb = try await store.api.query(mutation, variables: ["input": input])
            finish(uuid: result.saved.uuid)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private struct PublishedClimb: Decodable {
        struct Saved: Decodable { let uuid: String }
        let saved: Saved
    }
}
