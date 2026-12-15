import SwiftUI

struct BoardSetupSheet: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var selected: BoardConfig

    init(current: BoardConfig) {
        _selected = State(initialValue: current)
    }

    private var layout: CatalogLayout? { CatalogLayout.all.first { $0.matches(selected) } }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Board", selection: Binding(
                        get: { layout?.id ?? "" },
                        set: { id in
                            if let next = CatalogLayout.all.first(where: { $0.id == id }),
                               let preset = Catalog.boards.first(where: next.matches) {
                                selected = preset
                            }
                        }
                    )) {
                        ForEach(CatalogLayout.all) { layout in
                            Text(layout.name).tag(layout.id)
                        }
                    }
                    .pickerStyle(.navigationLink)
                    if let layout {
                        Picker("Size", selection: Binding(
                            get: { selected.sizeId },
                            set: { id in
                                guard let size = layout.sizes.first(where: { $0.id == id }) else { return }
                                selected.sizeId = size.id
                                selected.setIds = size.sets.map(\.id)
                            }
                        )) {
                            ForEach(layout.sizes) { size in
                                Text(size.name).tag(size.id)
                            }
                        }
                        .pickerStyle(.navigationLink)
                        .disabled(layout.sizes.count == 1)
                    }
                    Picker("Angle", selection: $selected.angle) {
                        ForEach(Catalog.angles(for: selected), id: \.self) { angle in
                            Text("\(angle)°").tag(angle)
                        }
                    }
                } footer: {
                    if selected.hardwareKey != store.board.hardwareKey &&
                        (store.current != nil || store.wall.connected) {
                        Text("Switching boards disconnects the wall and stops playback. Your queue stays saved.")
                    }
                }

                if let size = layout?.sizes.first(where: { $0.id == selected.sizeId }),
                   size.sets.count > 1 && selected.boardName != "moonboard" {
                    Section {
                        ForEach(size.sets) { holdSet in
                            Toggle(holdSet.name, isOn: Binding(
                                get: { selected.setIds.contains(holdSet.id) },
                                set: { enabled in
                                    var ids = Set(selected.setIds)
                                    if enabled { ids.insert(holdSet.id) } else { ids.remove(holdSet.id) }
                                    selected.setIds = ids.sorted()
                                }
                            ))
                        }
                    } header: {
                        Text("Hold sets")
                    } footer: {
                        if selected.setIds.isEmpty { Text("Choose at least one hold set.") }
                    }
                }

                SavedBoardShortcuts(owner: store.userId, selected: $selected)

                Section("Boards with offline climbs") {
                    ForEach(Catalog.presets, id: \.self) { board in
                        Button {
                            selected = board
                        } label: {
                            HStack {
                                Text("\(Catalog.title(for: board)) · \(board.angle)°")
                                Spacer()
                                if selected == board { Image(systemName: "checkmark") }
                            }
                        }
                        .accessibilityAddTraits(selected == board ? .isSelected : [])
                    }
                }
            }
            .navigationTitle("Board setup")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark", role: .cancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Use board", systemImage: "checkmark") {
                        store.board = selected
                        dismiss()
                    }
                    .disabled(selected.setIds.isEmpty || layout == nil)
                }
            }
        }
    }
}
