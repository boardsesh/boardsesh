import SwiftUI

struct DiscoverView: View {
    @Environment(AppStore.self) private var store
    @State private var search = ""
    @State private var filters = CatalogFilters()
    @State private var showSetup = false
    @State private var showFilters = false
    @State private var createClimb = false
    @State private var selection: Climb?
    @State private var results = CatalogResults()

    private var request: CatalogRequest {
        CatalogRequest(
            board: store.board,
            name: search.trimmingCharacters(in: .whitespacesAndNewlines),
            filters: filters
        )
    }

    var body: some View {
        NavigationStack {
            List {
                if results.request == request {
                    resultSections
                } else {
                    loadingRow
                }
            }
            .navigationTitle("Climbs")
            .navigationSubtitle(Catalog.title(for: store.board))
            .toolbar { toolbar }
            .searchable(text: $search, prompt: "Find a climb by name")
            .refreshable { await results.fetch(request, store: store) }
            .task(id: request) { [request] in
                if results.request == request, results.hasLiveResults { return }
                if results.request?.name != request.name, !request.name.isEmpty {
                    try? await Task.sleep(for: .milliseconds(300))
                }
                guard !Task.isCancelled else { return }
                await results.fetch(request, store: store)
            }
            .sheet(isPresented: $showFilters) {
                CatalogFilterSheet(initial: filters) { filters = $0 }
            }
            .sheet(isPresented: $showSetup) { BoardSetupSheet(current: store.board) }
            .sheet(isPresented: $createClimb) { CreateClimbView(board: store.board) }
            .navigationDestination(item: $selection) { climb in
                ClimbDetailView(climb: climb)
            }
        }
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItemGroup(placement: .topBarLeading) {
            Menu {
                Picker("Angle", selection: Binding(
                    get: { store.board.angle }, set: { store.board.angle = $0 }
                )) {
                    ForEach(Catalog.angles(for: store.board), id: \.self) { angle in
                        Text("\(angle)°").tag(angle)
                    }
                }
                .pickerStyle(.inline)
            } label: {
                Text("\(store.board.angle)°").monospacedDigit()
            }
            .accessibilityLabel("Board angle, \(store.board.angle) degrees")

            Button("Change board", systemImage: "square.grid.3x3") { showSetup = true }
        }
        ToolbarItemGroup(placement: .topBarTrailing) {
            Button("Create a climb", systemImage: "plus") { createClimb = true }
            Button("Filters", systemImage: filters.isFiltering ? "line.3.horizontal.decrease.circle.fill" :
                    "line.3.horizontal.decrease.circle") { showFilters = true }
                .accessibilityValue(filters.isFiltering ? Text("Active") : Text("Off"))
        }
    }

    @ViewBuilder private var resultSections: some View {
        if results.failed {
            HStack {
                Label("Couldn’t load more climbs", systemImage: "wifi.exclamationmark")
                    .font(.subheadline)
                Spacer()
                Button("Retry") {
                    Task { await results.fetch(request, store: store, page: results.retryPage) }
                }
                .buttonStyle(.glass)
            }
        }

        if !results.climbs.isEmpty {
            Section {
                ForEach(results.climbs) { climb in
                    climbRow(climb)
                }
                if results.loading {
                    loadingRow
                } else if results.hasMore && !results.failed {
                    Button("More climbs") {
                        Task { await results.fetch(request, store: store, page: results.nextPage) }
                    }
                }
            } header: {
                if results.hasLiveResults {
                    Text(filters.sort.label)
                } else {
                    Text("Offline climbs")
                }
            }
        } else if results.loading {
            loadingRow
        } else {
            ContentUnavailableView {
                Label("No climbs found", systemImage: "figure.climbing")
            } description: {
                if results.failed && !results.hasLiveResults {
                    Text("Choose a board with offline climbs in Board setup.")
                } else {
                    Text("Try a different angle, name or grade.")
                }
            } actions: {
                if !search.isEmpty || filters.isFiltering {
                    Button("Clear search and filters") {
                        filters = CatalogFilters()
                        search = ""
                    }
                    .buttonStyle(.glass)
                }
                if results.failed && !results.hasLiveResults {
                    Button("Board setup") { showSetup = true }
                        .buttonStyle(.glass)
                }
            }
            .listRowBackground(Color.clear)
        }
    }

    private var loadingRow: some View {
        ProgressView("Finding climbs…")
            .frame(maxWidth: .infinity)
            .listRowBackground(Color.clear)
    }

    private func climbRow(_ climb: Climb) -> some View {
        HStack {
            Button {
                store.play(climb)
                selection = climb
            } label: {
                ClimbRow(climb: climb)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("catalog.climb")
            .accessibilityHint("Plays the climb and opens its board")
            Menu {
                ClimbActions(climb: climb)
                Button("More by \(climb.setter)", systemImage: "person") {
                    search = ""
                    filters.setter = climb.setter
                }
            } label: {
                Image(systemName: "ellipsis").frame(minWidth: 44, minHeight: 44)
            }
            .accessibilityLabel("Actions for \(climb.name)")
        }
        .swipeActions(edge: .leading) {
            Button("Queue", systemImage: "text.badge.plus") { store.enqueue(climb) }
                .tint(.accentColor)
        }
        .swipeActions {
            let liked = store.isFavorite(climb)
            Button(liked ? "Unlike" : "Like", systemImage: liked ? "heart.slash" : "heart") {
                store.toggleFavorite(climb)
            }
            .tint(.pink)
        }
    }
}

@MainActor @Observable private final class CatalogResults {
    private(set) var request: CatalogRequest?
    private(set) var climbs: [Climb] = []
    private(set) var hasLiveResults = false
    private(set) var hasMore = false
    private(set) var loading = false
    private(set) var failed = false
    private(set) var nextPage = 0
    private(set) var retryPage = 0
    private var fetchID = UUID()

    func fetch(_ query: CatalogRequest, store: AppStore, page: Int = 0) async {
        guard page == 0 || (query == request && page == nextPage && !loading) else { return }
        let id = UUID()
        fetchID = id
        loading = true
        failed = false
        if request != query {
            request = query
            climbs = query.samples
            hasLiveResults = false
            hasMore = false
            nextPage = 0
        }
        defer { if fetchID == id { loading = false } }
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-NativeUITests") { return }
        #endif
        do {
            let response: CatalogPage = try await store.api.query(Catalog.query, variables: query.variables(page: page))
            guard fetchID == id, !Task.isCancelled else { return }
            let incoming = response.searchClimbs.climbs.map { $0.climb(on: query.board) }
            var previous = page == 0 ? [] : climbs
            var seen = Set(previous.map(\.id))
            previous.append(contentsOf: incoming.filter { seen.insert($0.id).inserted })
            climbs = previous
            nextPage = page + 1
            hasMore = response.searchClimbs.hasMore && !incoming.isEmpty
            hasLiveResults = true
        } catch {
            guard fetchID == id, !Task.isCancelled else { return }
            retryPage = page
            failed = true
        }
    }
}
