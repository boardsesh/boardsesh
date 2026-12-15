import Foundation

/// One climb across angles and repeats. Different board families may use the same UUID.
struct LoggedClimb: Hashable {
    let board: String
    let uuid: String

    init(_ climb: Climb) {
        board = climb.board.boardName
        uuid = climb.uuid
    }
}

struct LogbookSummary {
    struct Month: Identifiable {
        let id: Date
        let sends: Int
        let days: Int
    }

    struct Grade: Identifiable {
        let id: String
        let sends: Int
    }

    let ticks: [Tick]
    let firstSends: [Tick]
    let flashes: Int
    let days: Int
    let grades: [Grade]
    let topSends: [Tick]

    init(_ entries: [Tick], calendar: Calendar = .current) {
        ticks = entries.sorted { $0.date > $1.date }
        days = Set(entries.map { calendar.startOfDay(for: $0.date) }).count
        var sent = Set<LoggedClimb>()
        var flashed = Set<LoggedClimb>()
        var byGrade: [String: Set<LoggedClimb>] = [:]
        var graded: [String: [Tick]] = [:]
        var firsts: [Tick] = []
        for tick in ticks.reversed() where tick.outcome != .attempt {
            let climb = LoggedClimb(tick.climb)
            if sent.insert(climb).inserted { firsts.append(tick) }
            if tick.outcome == .flash { flashed.insert(climb) }
            let grade = tick.climb.difficulty
            if !grade.isEmpty && grade.contains(where: \.isNumber) {
                byGrade[grade, default: []].insert(climb)
                graded[grade, default: []].append(tick)
            }
        }
        firstSends = firsts
        flashes = flashed.count
        grades = byGrade.map { Grade(id: $0.key, sends: $0.value.count) }
            .sorted { Self.compare($0.id, $1.id) == .orderedDescending }
        var ranked = Set<LoggedClimb>()
        var top: [Tick] = []
        rankGrades: for grade in grades {
            for tick in graded[grade.id, default: []].reversed() {
                if ranked.insert(LoggedClimb(tick.climb)).inserted {
                    top.append(tick)
                    if top.count == 3 { break rankGrades }
                }
            }
        }
        topSends = top
    }

    // Keep 6b+/V4 ahead of 6b/V4, independent of how the locale sorts punctuation.
    private static func compare(_ first: String, _ second: String) -> ComparisonResult {
        func rank(_ label: String) -> String {
            let parts = label.lowercased().split(separator: "/")
            let scale = parts.first(where: { $0.hasPrefix("v") }) ?? ""
            return String(scale) + ":" + (parts.first ?? "").replacingOccurrences(of: "+", with: "z")
        }
        return rank(first).compare(rank(second), options: .numeric)
    }

    /// Repeats land only in the month of the first send in this period.
    func months(in year: Int, calendar: Calendar) -> [Month] {
        let sends = Dictionary(grouping: firstSends) { calendar.component(.month, from: $0.date) }
        let days = Dictionary(grouping: ticks) { calendar.component(.month, from: $0.date) }
        return (1...12).compactMap { month in
            guard let date = calendar.date(from: DateComponents(year: year, month: month)) else { return nil }
            let dates = days[month, default: []].map { calendar.startOfDay(for: $0.date) }
            return Month(id: date, sends: sends[month, default: []].count, days: Set(dates).count)
        }
    }

    static var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .autoupdatingCurrent
        return calendar
    }
}
