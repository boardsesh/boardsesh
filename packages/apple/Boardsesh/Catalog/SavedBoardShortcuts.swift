import SwiftUI

private struct BoardShortcut: Identifiable, Codable {
    var id = UUID()
    let name: String
    let config: BoardConfig
}

struct SavedBoardShortcuts: View {
    @AppStorage private var encoded: Data
    @Binding private var selected: BoardConfig
    @State private var naming = false
    @State private var name = ""
    @State private var removing: BoardShortcut?

    init(owner: String?, selected: Binding<BoardConfig>) {
        let key = owner.map { "account-" + $0 } ?? "guest"
        _encoded = AppStorage(wrappedValue: Data(), "board.shortcuts.\(key)")
        _selected = selected
    }

    private var shortcuts: [BoardShortcut] {
        get { (try? JSONDecoder().decode([BoardShortcut].self, from: encoded)) ?? [] }
        nonmutating set {
            if let bytes = try? JSONEncoder().encode(newValue) { encoded = bytes }
        }
    }

    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        Section {
            ForEach(shortcuts) { shortcut in
                Button {
                    selected = shortcut.config
                } label: {
                    HStack {
                        VStack(alignment: .leading) {
                            Text(shortcut.name).foregroundStyle(.primary)
                            Text("\(Catalog.title(for: shortcut.config)) · \(shortcut.config.angle)°")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        if selected == shortcut.config { Image(systemName: "checkmark") }
                    }
                    .frame(minHeight: 44)
                }
                .accessibilityAddTraits(selected == shortcut.config ? .isSelected : [])
                .swipeActions {
                    Button("Remove", systemImage: "trash", role: .destructive) { removing = shortcut }
                }
            }
            if !shortcuts.contains(where: { $0.config == selected }) {
                Button("Save this setup", systemImage: "bookmark") {
                    name = ""
                    naming = true
                }
                .disabled(selected.setIds.isEmpty)
            }
        } header: {
            Text("Saved boards")
        } footer: {
            Text("Shortcuts on this device remember the board size, hold sets and angle.")
        }
        .alert("Name this board", isPresented: $naming) {
            TextField("Board name", text: $name)
            Button("Cancel", role: .cancel) {}
            Button("Save") {
                shortcuts.append(BoardShortcut(name: trimmed, config: selected))
            }
            .disabled(trimmed.isEmpty || trimmed.count > 100)
        }
        .alert("Remove this shortcut?", isPresented: Binding(
            get: { removing != nil }, set: { if !$0 { removing = nil } }
        ), presenting: removing) { shortcut in
            Button("Cancel", role: .cancel) {}
            Button("Remove", role: .destructive) { shortcuts.removeAll { $0.id == shortcut.id } }
        } message: { shortcut in
            Text(shortcut.name)
        }
    }
}
