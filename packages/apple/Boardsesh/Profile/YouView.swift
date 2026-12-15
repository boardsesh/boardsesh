import Charts
import SwiftUI

struct YouView: View {
    @Environment(AppStore.self) private var store
    @State private var board: String?
    @State private var year: Int?
    @State private var editing: Tick?
    @State private var loading = false
    @State private var failure: String?
    @State private var imported: Int?
    private let calendar = LogbookSummary.calendar

    private func records(for year: Int?) -> [Tick] {
        store.ticks.filter { tick in
            if let board, board != tick.climb.board.boardName { return false }
            return year == nil || year == calendar.component(.year, from: tick.date)
        }
    }

    var body: some View {
        let summary = LogbookSummary(records(for: year), calendar: calendar)
        NavigationStack {
            List {
                Section {
                    if let name = store.userName {
                        Label(name, systemImage: "person.crop.circle.fill").font(.headline)
                    }
                    NavigationLink {
                        LogbookView(year: year, board: board)
                    } label: {
                        Label("Logbook", systemImage: "book.closed")
                            .badge(summary.ticks.count)
                    }
                    if store.userId != nil {
                        importButton
                    } else {
                        Button("Sign in", systemImage: "person.badge.plus") { store.showSettings = true }
                    }
                }
                if !store.ticks.isEmpty {
                    filters
                }
                if summary.ticks.isEmpty {
                    ContentUnavailableView {
                        Label("Nothing here yet", systemImage: "figure.climbing")
                    } description: {
                        if store.ticks.isEmpty {
                            Text("Log a tick on a climb to see your progress.")
                        } else {
                            Text("Nothing matches these filters.")
                        }
                    } actions: {
                        if !store.ticks.isEmpty {
                            Button("Reset") { year = nil; board = nil }
                                .buttonStyle(.glass)
                        }
                    }
                } else {
                    Section("Progress") {
                        ProfileNumbers(summary: summary)
                        recapLink(summary)
                    }
                    if !summary.grades.isEmpty {
                        Section("Grades") {
                            SendGradeChart(grades: summary.grades)
                        }
                    }
                    Section("Recent activity") {
                        ForEach(summary.ticks.prefix(4)) { tick in
                            Button {
                                editing = tick
                            } label: {
                                VStack(alignment: .leading) {
                                    Text(tick.date, style: .date).font(.caption).foregroundStyle(.secondary)
                                    TickRow(tick: tick)
                                }
                            }
                            .buttonStyle(.plain)
                            .accessibilityHint("Edit ascent")
                        }
                    }
                }
            }
            .navigationTitle("You")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Settings", systemImage: "gearshape") { store.showSettings = true }
                }
            }
            .sheet(item: $editing) { LogTickView(tick: $0) }
        }
        .id(store.userId)
        .onChange(of: store.userId) {
            editing = nil
            board = nil
            year = nil
            imported = nil
            failure = nil
        }
    }

    private var filters: some View {
        let years = Set(store.ticks.map { calendar.component(.year, from: $0.date) }).sorted(by: >)
        let boards = Set(store.ticks.map(\.climb.board.boardName)).sorted()
        return Section {
            Picker("Time range", selection: $year) {
                Text("All time").tag(Int?.none)
                ForEach(years, id: \.self) { choice in
                    Text(verbatim: String(choice)).tag(Optional(choice))
                }
            }
            if boards.count > 1 {
                Picker("Board", selection: $board) {
                    Text("All boards").tag(String?.none)
                    ForEach(boards, id: \.self) { name in
                        Text(name == "moonboard" ? "MoonBoard" : name.capitalized).tag(Optional(name))
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func recapLink(_ summary: LogbookSummary) -> some View {
        let latest = summary.ticks.first?.date ?? .now
        let selected = year ?? calendar.component(.year, from: latest)
        let annual = year == nil ? LogbookSummary(records(for: selected), calendar: calendar) : summary
        if annual.firstSends.count >= 10 {
            NavigationLink {
                YearRecapView(year: selected, summary: annual)
            } label: {
                Label("Your \(String(selected)) on the wall", systemImage: "play.circle.fill")
                    .foregroundStyle(.tint)
            }
        }
    }

    @ViewBuilder
    private var importButton: some View {
        Button {
            guard let user = store.userId else { return }
            loading = true
            failure = nil
            imported = nil
            Task {
                defer { loading = false }
                let count = store.ticks.count
                do {
                    try await LogbookService.importLogbook(into: store, userID: user)
                    guard store.userId == user else { return }
                    imported = max(0, store.ticks.count - count)
                } catch {
                    if store.userId == user { failure = error.localizedDescription }
                }
            }
        } label: {
            HStack {
                Label("Import from Boardsesh", systemImage: "icloud.and.arrow.down")
                Spacer()
                if loading { ProgressView() }
            }
        }
        .disabled(loading)
        if let failure { Text(failure).foregroundStyle(.red) }
        if let imported { Text("New entries: \(imported)").foregroundStyle(.secondary) }
    }
}

struct ProfileNumbers: View {
    let summary: LogbookSummary

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 16) { numbers }
            VStack(alignment: .leading, spacing: 12) { numbers }
        }
        .padding(.vertical, 8)
    }

    @ViewBuilder private var numbers: some View {
        metric("Sends", summary.firstSends.count)
        metric("Flashes", summary.flashes)
        metric("Climbing days", summary.days)
    }

    private func metric(_ label: LocalizedStringKey, _ count: Int) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(count, format: .number)
                .font(.title.bold().monospacedDigit())
                .foregroundStyle(.tint)
            Text(label).font(.subheadline).foregroundStyle(.secondary)
        }
        .fixedSize(horizontal: true, vertical: false)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

private struct SendGradeChart: View {
    let grades: [LogbookSummary.Grade]
    @ScaledMetric private var rowHeight: CGFloat = 32

    var body: some View {
        Chart(grades) { grade in
            BarMark(x: .value("Sends", grade.sends), y: .value("Grade", grade.id))
                .foregroundStyle(Color.accentColor.gradient)
                .cornerRadius(4)
                .accessibilityLabel(Text(grade.id))
                .accessibilityValue(Text(grade.sends, format: .number))
        }
        .chartYAxis { AxisMarks(position: .leading) }
        .chartXAxis { AxisMarks(values: .automatic(desiredCount: 4, roundLowerBound: true)) }
        .frame(height: rowHeight * CGFloat(grades.count) + 40)
        .padding(.vertical)
    }
}
