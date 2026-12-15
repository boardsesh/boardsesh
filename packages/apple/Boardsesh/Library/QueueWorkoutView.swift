import SwiftUI

/// The native 4×4 uses one climb per set. Tick edits and removals update
/// progress because the logbook is the source of truth for completed reps.
private struct RepPlan: Codable {
    let started: Date
    let ids: [String]
    let reps: Int
    let repRest: Int
    let setRest: Int

    func progress(in ticks: [Tick]) -> RepProgress? {
        let positions = Dictionary(ids.enumerated().map { ($1, $0) }, uniquingKeysWith: min)
        var counts = Array(repeating: 0, count: ids.count)
        var latest: Date?
        var rest = 0
        for tick in ticks.filter({ $0.date >= started }).sorted(by: { $0.date < $1.date }) {
            guard let set = positions[tick.climb.id], counts[set] < reps else { continue }
            counts[set] += 1
            latest = tick.date
            rest = counts[set] == reps ? setRest : repRest
        }
        guard let set = counts.firstIndex(where: { $0 < reps }) else { return nil }
        return RepProgress(set: set, rep: counts[set], restUntil: latest?.addingTimeInterval(Double(rest)))
    }
}

private struct RepProgress {
    let set: Int
    let rep: Int
    let restUntil: Date?
}

struct QueueWorkoutView: View {
    @Environment(AppStore.self) private var store
    @AppStorage private var saved: Data
    @State private var reps = 4
    @State private var sets = 4
    @State private var repRest = 15
    @State private var setRest = 180
    @State private var logging: Climb?
    @State private var ending = false

    init(owner: String) {
        _saved = AppStorage(wrappedValue: Data(), "library.reps.\(owner)")
    }

    var body: some View {
        Form {
            if let plan = try? JSONDecoder().decode(RepPlan.self, from: saved) {
                if let position = plan.progress(in: store.ticks) {
                    active(plan, position)
                    Button("End workout", role: .destructive) { ending = true }
                } else {
                    Label("Workout complete", systemImage: "checkmark.circle.fill")
                    Button("New workout") { saved = Data() }
                }
            } else {
                configuration
            }
        }
        .navigationTitle("Reps and sets")
        .sheet(item: $logging) { LogTickView(climb: $0) }
        .confirmationDialog("End this workout? Your ticks will stay in your logbook.", isPresented: $ending,
                            titleVisibility: .visible) {
            Button("End workout", role: .destructive) { saved = Data() }
        }
    }

    private var configuration: some View {
        var seen = Set<String>()
        let chosen = Array(store.queue.filter { seen.insert($0.id).inserted }.prefix(sets))
        return Group {
            Section {
                Stepper("Reps per set: \(reps)", value: $reps, in: 2...10)
                Stepper("Sets: \(sets)", value: $sets, in: 1...10)
                Stepper("Rest between reps: \(repRest) s", value: $repRest, in: 0...600, step: 5)
                Stepper("Rest between sets: \(setRest) s", value: $setRest, in: 0...900, step: 15)
            } footer: {
                Text("Climb each problem for one set. Log one tick per rep, including falls.")
            }
            Section("From your queue") {
                ForEach(chosen) { climb in ClimbRow(climb: climb) }
                if chosen.count < sets {
                    Text("Add \(sets - chosen.count) more to your queue or reduce the number of sets.")
                        .foregroundStyle(.secondary)
                } else {
                    Button("Start workout", systemImage: "play.fill") {
                        let plan = RepPlan(started: .now, ids: chosen.map(\.id), reps: reps,
                                           repRest: repRest, setRest: setRest)
                        if let encoded = try? JSONEncoder().encode(plan) {
                            saved = encoded
                            store.current = chosen.first
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func active(_ plan: RepPlan, _ position: RepProgress) -> some View {
        Section {
            Text("Rep \(position.rep + 1) of \(plan.reps) · Set \(position.set + 1) of \(plan.ids.count)")
                .font(.headline)
            if let deadline = position.restUntil {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    if context.date < deadline {
                        LabeledContent("Rest") {
                            Text(timerInterval: context.date...deadline, countsDown: true)
                                .monospacedDigit().multilineTextAlignment(.trailing)
                        }
                    } else {
                        Label("Ready for your next rep", systemImage: "timer")
                    }
                }
            }
            if let climb = store.queue.first(where: { $0.id == plan.ids[position.set] }) {
                LibraryClimbLink(climb: climb)
                Button("Play climb", systemImage: "play.fill") { store.play(climb) }
                Button("Log rep", systemImage: "checkmark.circle") { logging = climb }
            } else {
                Text("This climb left your queue. Add it back to continue.")
            }
        }
    }
}
