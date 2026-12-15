import SwiftUI

struct ClimbRow: View {
    let climb: Climb
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(spacing: 14) {
            if !typeSize.isAccessibilitySize {
                BoardDiagram(climb: climb)
                    .frame(width: 56, height: 64)
                    .clipShape(.rect(cornerRadius: 9))
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(climb.name).font(.headline).lineLimit(2)
                Text(climb.setter).font(.subheadline).foregroundStyle(.secondary)
                HStack(spacing: 8) {
                    Text(climb.difficulty).bold().foregroundStyle(Color.accentColor)
                    Text("\(climb.board.angle)°")
                    if climb.mirrored { Image(systemName: "arrow.left.and.right").accessibilityLabel("Mirrored") }
                    if climb.stars > 0 {
                        Label(climb.stars.formatted(.number.precision(.fractionLength(1))), systemImage: "star.fill")
                    }
                }
                .font(.caption)
                .foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 4)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

private struct PlaylistPresenter: ViewModifier {
    @State private var selection: Climb?

    func body(content: Content) -> some View {
        content.environment(\.playlistSelection, $selection)
            .sheet(item: $selection) { AddToPlaylistView(climb: $0) }
    }
}

extension EnvironmentValues {
    @Entry var playlistSelection: Binding<Climb?>? = nil
}

extension View {
    func playlistPresenter() -> some View { modifier(PlaylistPresenter()) }
}

struct ClimbActions: View {
    let climb: Climb
    @Environment(AppStore.self) private var store
    @Environment(\.playlistSelection) private var selection

    var body: some View {
        Button("Play now", systemImage: "play.fill") { store.play(climb) }
        if !store.queue.contains(where: { $0.id == climb.id }) {
            Button("Add to queue", systemImage: "text.line.last.and.arrowtriangle.forward") { store.enqueue(climb) }
        }
        Button {
            store.toggleFavorite(climb)
        } label: {
            if store.isFavorite(climb) { Label("Unlike", systemImage: "heart.slash") }
            else { Label("Like", systemImage: "heart") }
        }
        if let url = climb.publicURL {
            ShareLink(item: url, subject: Text(climb.name))
        }
        if let selection {
            Button("Add to playlist", systemImage: "text.badge.plus") { selection.wrappedValue = climb }
        }
    }
}
