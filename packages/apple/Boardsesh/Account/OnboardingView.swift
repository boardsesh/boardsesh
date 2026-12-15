import SwiftUI

struct OnboardingView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var selectingBoard = false

    private var preview: Climb? {
        Catalog.samples.first { $0.board.hardwareKey == store.board.hardwareKey }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 22) {
                    if let preview {
                        BoardDiagram(climb: preview)
                            .frame(height: 190)
                            .accessibilityHidden(true)
                    } else {
                        Image(systemName: "figure.climbing")
                            .font(.system(size: 80))
                            .foregroundStyle(.tint)
                            .accessibilityHidden(true)
                    }
                    Text("Welcome to Boardsesh")
                        .font(.largeTitle.bold())
                        .accessibilityAddTraits(.isHeader)
                    Text("Choose the board you’re climbing on to find routes that fit your wall.")
                        .foregroundStyle(.secondary)
                    Button {
                        selectingBoard = true
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "square.grid.3x3")
                            VStack(alignment: .leading) {
                                Text(Catalog.title(for: store.board)).font(.headline)
                                Text("Change board · \(store.board.angle)°")
                                    .font(.subheadline).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Image(systemName: "chevron.right")
                        }
                        .padding()
                        .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 24))
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Select a board, size, hold sets and angle")
                    if store.userId == nil {
                        if store.account.restoreFailed {
                            Button("Try restoring your account") { Task { await store.account.restore() } }
                        } else {
                            NavigationLink("Sign in or create an account") { SignInView() }
                                .frame(minHeight: 44)
                        }
                        Text("Guest climbs stay on this device, separate from your account.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
                .multilineTextAlignment(.center)
                .frame(maxWidth: 460)
                .padding(24)
                .frame(maxWidth: .infinity)
            }
            .safeAreaBar(edge: .bottom) {
                Button {
                    dismiss()
                } label: {
                    Text("Find climbs").frame(maxWidth: .infinity)
                }
                .buttonStyle(.glassProminent)
                .controlSize(.large)
                .frame(maxWidth: 460)
                .padding()
            }
            .sheet(isPresented: $selectingBoard) { BoardSetupSheet(current: store.board) }
        }
    }
}
