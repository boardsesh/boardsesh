import SwiftUI

struct TrainingView: View {
    @AppStorage private var saved: Data
    @State private var workout: IntervalWorkout

    init(owner: String) {
        let key = "library.intervals.\(owner)"
        _saved = AppStorage(wrappedValue: Data(), key)
        let stored = UserDefaults.standard.data(forKey: key) ?? Data()
        _workout = State(initialValue: (try? JSONDecoder().decode(IntervalWorkout.self, from: stored)) ?? IntervalWorkout())
    }

    var body: some View {
        Form {
            Section {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    timer(workout.phase(at: context.date))
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical)
            }
            Section("Intervals") {
                Stepper("Rounds: \(workout.rounds)", value: $workout.rounds, in: 1...30)
                Stepper("Climb: \(clock(workout.climbing))", value: $workout.climbing, in: 5...900, step: 5)
                Stepper("Rest: \(clock(workout.rest))", value: $workout.rest, in: 5...900, step: 5)
                    .disabled(workout.rounds == 1)
                LabeledContent("Total time", value: clock(workout.duration))
            }
            .disabled(!workout.editable)
            Section("Workouts") {
                Button("4 × 4 minutes with 4 minutes off") {
                    workout = IntervalWorkout(rounds: 4, climbing: 240, rest: 240)
                }
                Button("6 × 30 seconds with 90 seconds off") {
                    workout = IntervalWorkout(rounds: 6, climbing: 30, rest: 90)
                }
            }
            .disabled(!workout.editable)
        }
        .navigationTitle("Intervals")
        .onChange(of: workout) { _, updated in
            if let encoded = try? JSONEncoder().encode(updated) { saved = encoded }
        }
    }

    private func clock(_ seconds: Int) -> String {
        Duration.seconds(seconds).formatted(.time(pattern: .minuteSecond))
    }

    private func timer(_ phase: IntervalWorkout.Phase) -> some View {
        VStack(spacing: 16) {
            if phase.finished {
                Label("Workout complete", systemImage: "checkmark.circle.fill")
                    .font(.title2.bold())
            } else {
                Text("Round \(phase.round) of \(workout.rounds)")
                    .foregroundStyle(.secondary)
                Text(phase.resting ? "Rest" : "Climb")
                    .font(.title.bold())
                Text(clock(phase.remaining))
                    .font(.system(.largeTitle, design: .rounded, weight: .bold))
                    .monospacedDigit()
                ProgressView(value: Double(workout.duration - phase.totalRemaining), total: Double(workout.duration))
                    .accessibilityLabel("Workout progress")
            }
            GlassEffectContainer {
                HStack {
                    Button {
                        workout.reset()
                    } label: {
                        Label("Reset", systemImage: "arrow.counterclockwise").labelStyle(.iconOnly)
                    }
                    .buttonStyle(.glass)
                    .disabled(workout.editable)
                    if !phase.finished {
                        Button {
                            workout.toggle(at: .now)
                        } label: {
                            Label(workout.running ? "Pause" : workout.editable ? "Start" : "Resume",
                                  systemImage: workout.running ? "pause.fill" : "play.fill")
                        }
                        .buttonStyle(.glassProminent)
                    }
                }
                .controlSize(.large)
            }
        }
    }
}
