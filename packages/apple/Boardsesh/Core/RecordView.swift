import SwiftUI

struct RecordView: View {
    @Environment(AppStore.self) private var store
    @State private var log: Climb?
    @State private var finish = false
    @State private var notes = ""

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if let session = store.recording {
                        VStack(spacing: 18) {
                            TimelineView(.periodic(from: .now, by: 1)) { context in
                                Text(Duration.seconds(session.elapsed(at: context.date)), format: .time(pattern: .hourMinuteSecond))
                                    .font(.system(.largeTitle, design: .rounded, weight: .bold))
                                    .monospacedDigit()
                            }
                            SessionCounts(session: session)
                            GlassEffectContainer {
                                HStack {
                                    if session.pausedAt == nil {
                                        Button("Pause", systemImage: "pause.fill") { store.recording?.pausedAt = .now }
                                            .buttonStyle(.glass)
                                    } else {
                                        Button("Resume", systemImage: "play.fill") { store.recording?.resume(at: .now) }
                                            .buttonStyle(.glassProminent)
                                    }
                                    Button("Finish session", systemImage: "stop.fill") { finish = true }
                                        .buttonStyle(.glass)
                                }
                                .controlSize(.large)
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical)
                    } else {
                        VStack(spacing: 14) {
                            Image(systemName: "figure.climbing").font(.largeTitle).foregroundStyle(.tint)
                            Text("Track your session").font(.title2.bold())
                            Text("Start the clock, then log your climbs to see your sends and attempts here.")
                                .foregroundStyle(.secondary)
                            Button("Start session", systemImage: "play.fill") { store.recording = RecordedSession() }
                                .buttonStyle(.glassProminent)
                                .controlSize(.large)
                        }
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical)
                    }
                }
                .listRowBackground(Color.clear)
                if let session = store.recording {
                    if let climb = store.current, session.pausedAt == nil {
                        Section("Playing now") {
                            ClimbRow(climb: climb)
                            Button("Log a tick", systemImage: "checkmark") { log = climb }
                        }
                    }
                    SessionTicks(session: session)
                }
                if !store.sessions.isEmpty {
                    Section("Past sessions") {
                        ForEach(store.sessions) { session in
                            NavigationLink {
                                List {
                                    SessionCounts(session: session)
                                    if !session.notes.isEmpty { Text(session.notes) }
                                    SessionTicks(session: session)
                                    HealthExportButton(sessionID: session.id)
                                }
                                .navigationTitle(session.start.formatted(date: .abbreviated, time: .shortened))
                            } label: {
                                LabeledContent {
                                    Text(Duration.seconds(session.elapsed(at: .now)), format: .time(pattern: .hourMinuteSecond))
                                } label: {
                                    Text(session.start, format: .dateTime.month().day().year().hour().minute())
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Record")
            .sheet(item: $log) { LogTickView(climb: $0) }
            .sheet(isPresented: $finish) {
                NavigationStack {
                    Form {
                        TextField("Session notes", text: $notes, axis: .vertical).lineLimit(3...8)
                    }
                    .navigationTitle("Finish session")
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { finish = false } }
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Save") {
                                store.recording?.notes = notes
                                store.finishRecording()
                                notes = ""
                                finish = false
                            }
                        }
                    }
                }
                .presentationDetents([.medium, .large])
            }
        }
    }
}

private struct SessionCounts: View {
    @Environment(AppStore.self) private var store
    let session: RecordedSession

    var body: some View {
        let ticks = store.ticks.filter { session.tickIDs.contains($0.id) }
        HStack(spacing: 16) {
            metric("Sends", count: ticks.filter { $0.outcome != .attempt }.count)
            Divider().frame(height: 40)
            metric("Attempts", count: ticks.reduce(0) { $0 + $1.attempts })
        }
    }

    private func metric(_ title: LocalizedStringKey, count: Int) -> some View {
        VStack(spacing: 4) {
            Text(count, format: .number).font(.title2.bold().monospacedDigit())
            Text(title).font(.subheadline).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }
}

private struct SessionTicks: View {
    @Environment(AppStore.self) private var store
    let session: RecordedSession

    var body: some View {
        Section("Session log") {
            if session.tickIDs.isEmpty {
                Text("Log a tick from your queue to add it here.").foregroundStyle(.secondary)
            }
            ForEach(store.ticks.filter { session.tickIDs.contains($0.id) }) { tick in
                NavigationLink {
                    ClimbDetailView(climb: tick.climb)
                } label: {
                    Label(tick.climb.name, systemImage: tick.outcome.symbol)
                    Spacer()
                    Text(tick.outcome.title).foregroundStyle(.secondary)
                }
            }
        }
    }
}
