import SwiftUI

struct ClimbHistoryView: View {
    let climb: Climb

    var body: some View {
        LogbookView(climb: climb)
    }
}

struct LogbookView: View {
    @Environment(AppStore.self) private var store
    @State private var search = ""
    @State private var filter: TickOutcome?
    @State private var editing: Tick?
    var climb: Climb?
    var year: Int?
    var board: String?

    private var matches: [Tick] {
        store.ticks.filter { tick in
            if let climb, LoggedClimb(tick.climb) != LoggedClimb(climb) { return false }
            if let year, LogbookSummary.calendar.component(.year, from: tick.date) != year { return false }
            if let board, tick.climb.board.boardName != board { return false }
            if let filter, tick.outcome != filter { return false }
            return search.isEmpty || [tick.climb.name, tick.climb.setter, tick.notes, tick.climb.difficulty]
                .contains { $0.localizedStandardContains(search) }
        }
        .sorted { $0.date > $1.date }
    }

    var body: some View {
        let days = Dictionary(grouping: matches) { Calendar.current.startOfDay(for: $0.date) }
        List {
            ForEach(days.keys.sorted(by: >), id: \.self) { date in
                Section {
                    ForEach(days[date] ?? []) { tick in
                        Button {
                            editing = tick
                        } label: {
                            TickRow(tick: tick)
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint("Edit ascent")
                        .contextMenu {
                            Button("Edit ascent", systemImage: "pencil") { editing = tick }
                            if tick.climb.board.sizeId > 0 {
                                ClimbActions(climb: tick.climb)
                            }
                        }
                    }
                } header: {
                    Text(date, format: .dateTime.year().month(.wide).day())
                }
            }
        }
        .overlay {
            if days.isEmpty {
                if !search.isEmpty {
                    ContentUnavailableView.search(text: search)
                } else {
                    ContentUnavailableView("Nothing here yet", systemImage: "book.closed")
                }
            }
        }
        .navigationTitle(climb?.name ?? String(localized: "Logbook"))
        .searchable(text: $search, prompt: "Climbs, setters or notes")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Picker("Status", selection: $filter) {
                        Text("All").tag(TickOutcome?.none)
                        ForEach(TickOutcome.allCases, id: \.self) { status in
                            Label(status.title, systemImage: status.symbol).tag(Optional(status))
                        }
                    }
                } label: {
                    Label("Filters", systemImage: filter == nil
                        ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill")
                }
            }
        }
        .sheet(item: $editing) { LogTickView(tick: $0) }
    }
}

struct TickRow: View {
    let tick: Tick

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Image(systemName: tick.outcome.symbol)
                .foregroundStyle(.tint)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(tick.climb.name).font(.headline)
                ViewThatFits(in: .horizontal) {
                    HStack { metadata }
                    VStack(alignment: .leading) { metadata }
                }
                .font(.subheadline)
                .foregroundStyle(.secondary)
                if tick.rating > 0 {
                    Text(verbatim: String(repeating: "★", count: min(5, tick.rating)))
                        .font(.caption)
                        .accessibilityLabel(Text("\(tick.rating) stars"))
                }
                if !tick.notes.isEmpty {
                    Text(tick.notes).font(.callout).lineLimit(2)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 4)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var metadata: some View {
        Text(tick.outcome.title)
        Text(verbatim: "\(tick.climb.difficulty) · \(tick.climb.board.angle)°")
        Text("Tries: \(tick.attempts)")
        Text(tick.date, style: .time)
    }
}
