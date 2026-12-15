import SwiftUI

extension TickOutcome {
    var title: LocalizedStringKey {
        switch self {
        case .flash: "Flash"
        case .send: "Send"
        case .attempt: "Attempt"
        }
    }

    var symbol: String {
        switch self {
        case .flash: "bolt.fill"
        case .send: "checkmark.circle.fill"
        case .attempt: "arrow.clockwise"
        }
    }
}

struct LogTickView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var draft: Tick
    @State private var useAccount = true
    @State private var saving = false
    @State private var privacy: TickPrivacy?
    @State private var audience: String?
    @State private var hasRemoteHistory: Bool?
    @State private var error: String?
    @State private var selectedOutcome: TickOutcome?
    private let editing: Bool

    init(climb: Climb) {
        editing = false
        _draft = State(initialValue: Tick(climb: climb, outcome: .send))
    }

    init(tick: Tick) {
        editing = true
        _draft = State(initialValue: tick)
        _selectedOutcome = State(initialValue: tick.outcome)
        _useAccount = State(initialValue: tick.serverID != nil)
    }

    private var canFlash: Bool {
        if editing && draft.outcome == .flash { return true }
        if sync && !editing && hasRemoteHistory != false { return false }
        return !store.ticks.contains {
            $0.id != draft.id && LoggedClimb($0.climb) == LoggedClimb(draft.climb) && $0.date <= draft.date
        }
    }

    private var outcome: TickOutcome {
        if let selectedOutcome, selectedOutcome != .flash || canFlash { return selectedOutcome }
        return draft.attempts == 1 && canFlash ? .flash : .send
    }

    private var sync: Bool {
        draft.serverID != nil || (store.userId != nil && useAccount && !draft.climb.uuid.hasPrefix("local-"))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ClimbRow(climb: draft.climb)
                    Picker("Status", selection: Binding(get: { outcome }, set: { choice in
                        selectedOutcome = choice
                        if choice == .flash { draft.attempts = 1 }
                    })) {
                        ForEach(TickOutcome.allCases, id: \.self) { status in
                            if status != .flash || canFlash { Text(status.title).tag(status) }
                        }
                    }
                    .pickerStyle(.segmented)
                    Stepper(value: $draft.attempts, in: 1...999) {
                        LabeledContent("Tries", value: draft.attempts.formatted())
                    }
                    .onChange(of: draft.attempts) {
                        if draft.attempts > 1, selectedOutcome == .flash { selectedOutcome = .send }
                    }
                    DatePicker("Date", selection: $draft.date, in: ...Date.now)
                    if outcome != .attempt {
                        Picker("Stars", selection: $draft.rating) {
                            Text("Unrated").tag(0)
                            ForEach(1...5, id: \.self) { count in
                                Text(verbatim: String(repeating: "★", count: count))
                                    .accessibilityLabel(Text("\(count) stars"))
                                    .tag(count)
                            }
                        }
                    }
                }
                Section("Note") {
                    TextField("How did it go?", text: $draft.notes, axis: .vertical)
                        .lineLimit(3...8)
                    if draft.notes.utf16.count > 1800 {
                        Text("\(draft.notes.utf16.count) / 2000")
                            .foregroundStyle(draft.notes.utf16.count > 2000 ? Color.red : Color.secondary)
                    }
                }
                Section {
                    if store.userId != nil && draft.serverID == nil && !draft.climb.uuid.hasPrefix("local-") {
                        Toggle("Save to Boardsesh", isOn: $useAccount)
                        if sync, let privacy, privacy.enabled {
                            Picker("Who can see this tick?", selection: $audience) {
                                if !privacy.isPrivate {
                                    Text("Everyone").tag(Optional("public"))
                                }
                                Text("Followers").tag(Optional("followers"))
                                Text("Only me").tag(Optional("only_me"))
                            }
                        }
                    } else if sync {
                        Label("Boardsesh", systemImage: "icloud")
                    } else {
                        Label("On this device", systemImage: "internaldrive")
                    }
                    if sync && draft.serverID == nil && privacy == nil && error == nil {
                        ProgressView("Checking your account…")
                    }
                } footer: {
                    if sync {
                        Text("People who can see this tick can also read your note.")
                    } else {
                        Text("Saved only on this device.")
                    }
                }
                if let error {
                    Text(error).foregroundStyle(.red)
                }
            }
            .disabled(saving)
            .navigationTitle(editing ? Text("Edit ascent") : Text("Log a tick"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", role: .cancel) { dismiss() }.disabled(saving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button("Save", role: .confirm) {
                            saving = true
                            Task { await save() }
                        }
                        .disabled(draft.notes.utf16.count > 2000 || (sync && draft.serverID == nil && privacy == nil))
                    }
                }
            }
        }
        .task(id: sync) {
            error = nil
            guard sync, draft.serverID == nil, privacy == nil else { return }
            do {
                let settings = try await LogbookService.privacy(in: store)
                if !editing {
                    hasRemoteHistory = try? await LogbookService.hasHistory(for: draft.climb, in: store)
                }
                try Task.checkCancellation()
                privacy = settings
                audience = settings.isPrivate ? "followers" : "public"
                error = nil
            } catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
        }
        .interactiveDismissDisabled(saving)
        .presentationDetents([.large])
        .onChange(of: store.userId) { dismiss() }
    }

    private func save() async {
        defer { saving = false }
        error = nil
        var tick = draft
        tick.outcome = outcome
        if outcome == .flash { tick.attempts = 1 }
        if outcome == .attempt { tick.rating = 0 }
        if sync {
            guard let user = store.userId else { return }
            do {
                tick = try await LogbookService.save(
                    tick, to: store, userID: user, privacy: privacy, audience: audience
                )
                guard user == store.userId else { return }
            } catch is CancellationError {
                return
            } catch {
                self.error = error.localizedDescription
                return
            }
        }
        if let index = store.ticks.firstIndex(where: { $0.id == tick.id }) {
            store.ticks[index] = tick
        } else {
            store.ticks.insert(tick, at: 0)
        }
        dismiss()
    }
}
