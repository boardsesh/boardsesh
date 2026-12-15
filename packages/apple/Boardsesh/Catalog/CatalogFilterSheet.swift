import SwiftUI

struct CatalogFilterSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var draft: CatalogFilters
    let apply: (CatalogFilters) -> Void

    init(initial: CatalogFilters, apply: @escaping (CatalogFilters) -> Void) {
        _draft = State(initialValue: initial)
        self.apply = apply
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Grade range") {
                    Picker("Minimum", selection: $draft.minimum) {
                        ForEach(0...draft.maximum, id: \.self) { grade in
                            Text("V\(grade)").tag(grade)
                        }
                    }
                    Picker("Maximum", selection: $draft.maximum) {
                        ForEach(draft.minimum..<CatalogFilters.lowerIDs.count, id: \.self) { grade in
                            Text("V\(grade)").tag(grade)
                        }
                    }
                }

                Section {
                    Picker("Minimum rating", selection: $draft.rating) {
                        Text("Any").tag(0)
                        ForEach(1...5, id: \.self) { rating in
                            Label("\(rating)", systemImage: "star.fill").tag(rating)
                        }
                    }

                    Picker("Minimum ascents", selection: $draft.ascents) {
                        Text("Any").tag(0)
                        ForEach([1, 5, 10, 25, 50, 100, 500], id: \.self) { count in
                            Text(count, format: .number).tag(count)
                        }
                    }

                    Toggle("Benchmarks only", isOn: $draft.benchmarks)

                    TextField("Setter username", text: $draft.setter)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }

                Section {
                    Picker("Sort by", selection: $draft.sort) {
                        ForEach(CatalogSort.allCases, id: \.self) { order in
                            Text(order.label).tag(order)
                        }
                    }
                    Button("Reset filters and sorting") { draft = CatalogFilters() }
                        .disabled(draft == CatalogFilters())
                }
            }
            .navigationTitle("Filters")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark", role: .cancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Apply", systemImage: "checkmark") {
                        apply(draft)
                        dismiss()
                    }
                }
            }
        }
    }
}
