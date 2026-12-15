import SwiftUI

/// Uses the same coordinate system as the compact board. Scroll rather than cropping
/// the route when a climber enlarges the holds or rotates into landscape.
struct ExpandedWallView: View {
    let board: BoardConfig
    let geometry: BoardGeometry
    let codes: [Int: Int]
    var mirrored = false
    var onChange: ((BoardHold, Int?) -> Void)?
    @Environment(\.dismiss) private var dismiss
    @State private var zoom = 1
    @State private var selection: BoardHold?

    var body: some View {
        NavigationStack {
            GeometryReader { viewport in
                let width = min(viewport.size.width, viewport.size.height * geometry.aspectRatio) * CGFloat(zoom)
                ScrollView([.horizontal, .vertical]) {
                    HoldMap(
                        board: board, geometry: geometry, codes: codes, mirrored: mirrored,
                        showArt: true, onSelect: onChange == nil ? nil : { selection = $0 }
                    )
                    .frame(width: width, height: width / geometry.aspectRatio)
                }
                .defaultScrollAnchor(.center)
            }
            .navigationTitle(Catalog.title(for: board))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                ToolbarItemGroup(placement: .bottomBar) {
                    Button("Zoom out", systemImage: "minus.magnifyingglass") { zoom -= 1 }
                        .disabled(zoom == 1)
                    Button("\(zoom)×") { zoom = 1 }
                        .accessibilityHint("Reset zoom")
                    Button("Zoom in", systemImage: "plus.magnifyingglass") { zoom += 1 }
                        .disabled(zoom == 5)
                }
            }
            .sheet(item: $selection) { hold in
                NavigationStack {
                    List {
                        ForEach(BoardRole.allCases) { role in
                            if board.boardName != "moonboard" || role != .foot {
                                Button {
                                    onChange?(hold, role.code(on: board))
                                    selection = nil
                                } label: {
                                    HStack {
                                        Label(role.name, systemImage: role.symbol)
                                        Spacer()
                                        if codes[hold.id] == role.code(on: board) {
                                            Image(systemName: "checkmark")
                                        }
                                    }
                                }
                            }
                        }
                        if codes[hold.id] != nil {
                            Button("Remove hold", role: .destructive) {
                                onChange?(hold, nil)
                                selection = nil
                            }
                        }
                    }
                    .navigationTitle(board.boardName == "moonboard" ? hold.moonCoordinate : String(localized: "Hold \(hold.id)"))
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar { Button("Cancel") { selection = nil } }
                }
                .presentationDetents([.medium, .large])
            }
        }
    }
}
