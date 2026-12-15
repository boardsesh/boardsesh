import HealthKit
import SwiftUI

struct HealthExportButton: View {
    @Environment(AppStore.self) private var store
    let sessionID: UUID
    @State private var saving = false
    @State private var error: String?
    @State private var confirm = false

    var body: some View {
        if HKHealthStore.isHealthDataAvailable(),
           let session = store.sessions.first(where: { $0.id == sessionID }) {
            Section {
                if session.healthWorkoutID != nil {
                    Label("Saved to Apple Health", systemImage: "checkmark.circle")
                } else {
                    Button("Save to Apple Health", systemImage: "heart.fill") { confirm = true }
                        .disabled(saving || session.elapsed(at: .now) < 1)
                        .confirmationDialog("Save this climbing workout to Apple Health?", isPresented: $confirm) {
                            Button("Save workout") {
                                saving = true
                                Task { await export(session) }
                            }
                        } message: {
                            Text("Only workout times and pauses are shared. Your notes stay in Boardsesh.")
                        }
                    if saving { ProgressView() }
                    if let error { Text(error).foregroundStyle(.secondary) }
                }
            }
        }
    }

    private func export(_ session: RecordedSession) async {
        defer { saving = false }
        error = nil
        guard let end = session.end, end > session.start else { return }
        let health = HKHealthStore()
        let type = HKObjectType.workoutType()
        do {
            try await health.requestAuthorization(toShare: [type], read: [])
            guard health.authorizationStatus(for: type) == .sharingAuthorized else {
                error = String(localized: "Allow workout sharing in Health to save this session.")
                return
            }
            guard store.account.userID == store.userId else { return }
            let configuration = HKWorkoutConfiguration()
            configuration.activityType = .climbing
            configuration.locationType = .indoor
            let builder = HKWorkoutBuilder(healthStore: health, configuration: configuration, device: nil)
            try await builder.beginCollection(at: session.start)
            try await builder.addMetadata([
                HKMetadataKeySyncIdentifier: session.id.uuidString,
                HKMetadataKeySyncVersion: 1
            ])
            let events = (session.pauses ?? []).flatMap { interval in
                [
                    HKWorkoutEvent(type: .pause, dateInterval: DateInterval(start: interval.start, duration: 0), metadata: nil),
                    HKWorkoutEvent(type: .resume, dateInterval: DateInterval(start: interval.end, duration: 0), metadata: nil)
                ]
            }
            if !events.isEmpty { try await builder.addWorkoutEvents(events) }
            try await builder.endCollection(at: end)
            guard let workout = try await builder.finishWorkout() else {
                error = String(localized: "Health couldn’t save this workout.")
                return
            }
            store.recordHealthExport(sessionID: session.id, workoutID: workout.uuid)
        } catch {
            self.error = error.localizedDescription
        }
    }
}
