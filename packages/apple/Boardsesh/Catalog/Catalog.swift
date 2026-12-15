import Foundation

struct CatalogLayout: Decodable, Identifiable {
    struct HoldSet: Decodable, Identifiable {
        let id: Int
        let name: String
    }

    struct Size: Decodable, Identifiable {
        let id: Int
        let name: String
        let sets: [HoldSet]
    }

    let brand: String
    let layout: Int
    let name: String
    let sizes: [Size]

    var id: String { "\(brand)-\(layout)" }

    func matches(_ board: BoardConfig) -> Bool {
        board.boardName == brand && board.layoutId == layout
    }

    func config(for size: Size) -> BoardConfig {
        BoardConfig(
            boardName: brand, layoutId: layout, sizeId: size.id,
            setIds: size.sets.map(\.id), angle: brand == "kilter" && layout == 8 ? 35 : 40
        )
    }

    static let all: [CatalogLayout] = {
        guard let url = Bundle.main.url(forResource: "BoardCatalog", withExtension: "json"),
              let bytes = try? Data(contentsOf: url),
              let layouts = try? JSONDecoder().decode([CatalogLayout].self, from: bytes)
        else { return [] }
        return layouts
    }()
}

enum Catalog {
    // Keep these presets aligned with the board geometry bundled by the player.
    static let presets: [BoardConfig] = [
        BoardConfig(boardName: "kilter", layoutId: 8, sizeId: 25, setIds: [26, 27, 28, 29], angle: 35),
        BoardConfig(boardName: "moonboard", layoutId: 3, sizeId: 1, setIds: [5, 6, 7, 8, 9, 10], angle: 40),
        BoardConfig(boardName: "tension", layoutId: 10, sizeId: 10, setIds: [12, 13, 14, 15], angle: 40),
        BoardConfig(boardName: "tension", layoutId: 11, sizeId: 10, setIds: [12, 13], angle: 40)
    ]

    static let boards: [BoardConfig] = presets + CatalogLayout.all.flatMap { layout in
        layout.sizes.map(layout.config).filter { !presets.contains($0) }
    }

    static func title(for board: BoardConfig) -> String {
        CatalogLayout.all.first { $0.matches(board) }?.name ?? board.boardName.capitalized
    }

    static func angles(for board: BoardConfig) -> [Int] {
        switch board.boardName {
        case "moonboard": [25, 40]
        case "grasshopper": Array(stride(from: -5, through: 70, by: 5))
        default: Array(stride(from: 0, through: 70, by: 5))
        }
    }

    // A snapshot of packages/mobile/src/lib/board-render/fixtures/recorded-climbs.json.
    // Preserve the original angles. Grades and ascents cannot be moved to another angle.
    static let recorded: [BoardConfig: [CatalogRecord]] = {
        guard let url = Bundle.main.url(forResource: "BundledClimbs", withExtension: "json"),
              let bytes = try? Data(contentsOf: url),
              let records = try? JSONDecoder().decode([String: [CatalogRecord]].self, from: bytes)
        else { return [:] }
        var result: [BoardConfig: [CatalogRecord]] = [:]
        for board in presets {
            let key = "\(board.boardName)-\(board.layoutId)"
            result[board] = records[key]?.filter { $0.angle == board.angle }
        }
        return result
    }()

    static let samples: [Climb] = presets.flatMap { board in
        recorded[board, default: []].map { $0.climb(on: board) }
    }

    static let query = """
        query SearchClimbs($input: ClimbSearchInput!) {
          searchClimbs(input: $input) {
            climbs {
              uuid name setter_username difficulty frames angle stars quality_average
              ascensionist_count description mirrored benchmark_difficulty
            }
            hasMore
          }
        }
        """
}

struct CatalogPage: Decodable {
    struct Results: Decodable {
        let climbs: [CatalogRecord]
        let hasMore: Bool
    }
    let searchClimbs: Results
}

struct CatalogRecord: Decodable {
    let uuid: String
    let name: String
    let setter_username: String
    let difficulty: String
    let frames: String
    let angle: Int
    let stars: Double
    let quality_average: String
    let ascensionist_count: Int
    let description: String?
    let mirrored: Bool?
    let benchmark_difficulty: String?

    var quality: Double { Double(quality_average) ?? stars }

    func climb(on board: BoardConfig) -> Climb {
        Climb(
            uuid: uuid, name: name, setter: setter_username, difficulty: difficulty,
            frames: frames, board: board, stars: stars, ascents: ascensionist_count,
            notes: description, mirrored: mirrored ?? false
        )
    }
}

enum CatalogSort: String, CaseIterable {
    case ascents, quality, difficulty, name

    var label: String {
        switch self {
        case .ascents: String(localized: "Most ascents")
        case .quality: String(localized: "Highest rated")
        case .difficulty: String(localized: "Easiest first")
        case .name: String(localized: "Name")
        }
    }

    func precedes(_ first: CatalogRecord, _ second: CatalogRecord) -> Bool {
        switch self {
        case .ascents: first.ascensionist_count > second.ascensionist_count
        case .quality: first.quality > second.quality
        case .difficulty: first.difficulty < second.difficulty
        case .name: first.name.localizedStandardCompare(second.name) == .orderedAscending
        }
    }
}

struct CatalogFilters: Equatable {
    // Inclusive V-grade bounds on the shared boulder-grade scale.
    static let lowerIDs = [10, 13, 15, 16, 18, 20, 22, 23, 24, 26, 27, 28, 29, 30, 31, 32, 33]
    var minimum = 0
    var maximum = lowerIDs.count - 1
    var rating = 0
    var ascents = 0
    var setter = ""
    var benchmarks = false
    var sort = CatalogSort.ascents

    var isFiltering: Bool {
        minimum > 0 || maximum < Self.lowerIDs.count - 1 || rating > 0 || ascents > 0 ||
            !setter.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || benchmarks
    }
}

struct CatalogRequest: Equatable {
    let board: BoardConfig
    let name: String
    let filters: CatalogFilters

    private var setterName: String { filters.setter.trimmingCharacters(in: .whitespacesAndNewlines) }

    func variables(page: Int) -> [String: Any] {
        // The server's offset, like useInfiniteSearchClimbs, counts pages from zero.
        var input: [String: Any] = [
            "boardName": board.boardName, "layoutId": board.layoutId, "sizeId": board.sizeId,
            "setIds": board.setIds.map(String.init).joined(separator: ","), "angle": board.angle,
            "page": page, "pageSize": 30, "boulders": true, "routes": false,
            "sortBy": filters.sort.rawValue,
            "sortOrder": filters.sort == .difficulty || filters.sort == .name ? "asc" : "desc"
        ]
        if !name.isEmpty { input["name"] = name }
        if !setterName.isEmpty { input["setter"] = [setterName] }
        if filters.rating > 0 { input["minRating"] = filters.rating }
        if filters.ascents > 0 { input["minAscents"] = filters.ascents }
        if filters.benchmarks { input["onlyBenchmarks"] = true }
        var lowerIDs = CatalogFilters.lowerIDs
        // MoonBoard calls 6A V2. The other boards put it at the start of V3.
        if board.boardName == "moonboard" { lowerIDs[3] = 17 }
        if filters.minimum > 0 { input["minGrade"] = lowerIDs[filters.minimum] }
        if filters.maximum < CatalogFilters.lowerIDs.count - 1 {
            input["maxGrade"] = lowerIDs[filters.maximum + 1] - 1
        }
        return ["input": input]
    }

    var samples: [Climb] {
        Catalog.recorded[board, default: []].filter { record in
            guard name.isEmpty || record.name.localizedStandardContains(name),
                  setterName.isEmpty || record.setter_username.caseInsensitiveCompare(setterName) == .orderedSame,
                  record.quality >= Double(filters.rating),
                  record.ascensionist_count >= filters.ascents,
                  !filters.benchmarks || record.benchmark_difficulty != nil,
                  let grade = record.difficulty.split(separator: "V").last.flatMap({ Int($0) })
            else { return false }
            return (filters.minimum...filters.maximum).contains(grade)
        }.sorted(by: filters.sort.precedes).map { $0.climb(on: board) }
    }
}
