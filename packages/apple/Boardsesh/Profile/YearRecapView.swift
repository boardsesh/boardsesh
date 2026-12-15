import Charts
import SwiftUI

struct YearRecapView: View {
    let year: Int
    let summary: LogbookSummary
    @State private var page = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var pages: Int { summary.topSends.isEmpty ? 2 : 3 }

    var body: some View {
        TabView(selection: $page) {
            storyPage("Climbing days", symbol: "calendar") {
                ProfileNumbers(summary: summary)
                MonthChart(months: summary.months(in: year, calendar: LogbookSummary.calendar), showDays: true)
            }.tag(0)
            storyPage("Sends per month", symbol: "chart.bar.fill") {
                Text(summary.firstSends.count, format: .number)
                    .font(.largeTitle.bold().monospacedDigit())
                MonthChart(months: summary.months(in: year, calendar: LogbookSummary.calendar), showDays: false)
            }.tag(1)
            if !summary.topSends.isEmpty {
                storyPage("Top sends", symbol: "mountain.2.fill") {
                    ForEach(summary.topSends) { tick in
                        if tick.climb.board.sizeId > 0 {
                            NavigationLink {
                                ClimbDetailView(climb: tick.climb)
                            } label: {
                                ClimbRow(climb: tick.climb)
                            }
                            .buttonStyle(.plain)
                        } else {
                            ClimbRow(climb: tick.climb)
                        }
                        Divider()
                    }
                }.tag(2)
            }
        }
        .tabViewStyle(.page(indexDisplayMode: .never))
        .background(Color.accentColor.opacity(0.07).gradient)
        .navigationTitle("Your \(String(year))")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                ShareLink(item: shareText)
            }
        }
        .safeAreaInset(edge: .bottom) {
            GlassEffectContainer {
                HStack(spacing: 12) {
                    Button("Previous page", systemImage: "chevron.backward") { select(page - 1) }
                        .disabled(page == 0)
                    Text("\(page + 1) / \(pages)")
                        .font(.body.monospacedDigit())
                        .accessibilityLabel(Text("Page \(page + 1) of \(pages)"))
                    Button("Next page", systemImage: "chevron.forward") { select(page + 1) }
                        .disabled(page == pages - 1)
                }
                .labelStyle(.iconOnly)
                .controlSize(.large)
                .buttonStyle(.glass)
            }
            .padding()
        }
    }

    private var shareText: String {
        [
            "Boardsesh · " + String(year),
            String(localized: "Sends") + " · " + summary.firstSends.count.formatted(),
            String(localized: "Flashes") + " · " + summary.flashes.formatted(),
            String(localized: "Climbing days") + " · " + summary.days.formatted()
        ].joined(separator: "\n")
    }

    private func select(_ selection: Int) {
        withAnimation(reduceMotion ? nil : .default) { page = selection }
    }

    private func storyPage<Content: View>(
        _ title: LocalizedStringKey, symbol: String, @ViewBuilder content: () -> Content
    ) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Image(systemName: symbol)
                    .font(.largeTitle)
                    .foregroundStyle(.tint)
                    .accessibilityHidden(true)
                Text(title).font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
                content()
            }
            .frame(maxWidth: 672, alignment: .leading)
            .padding(24)
            .frame(maxWidth: .infinity)
        }
    }
}

private struct MonthChart: View {
    let months: [LogbookSummary.Month]
    let showDays: Bool

    var body: some View {
        Chart(months) { month in
            BarMark(
                x: .value("Month", month.id, unit: .month),
                y: .value("Count", showDays ? month.days : month.sends)
            )
            .cornerRadius(5)
            .foregroundStyle(Color.accentColor.gradient)
            .accessibilityLabel(Text(month.id, format: .dateTime.month(.wide)))
            .accessibilityValue(Text(showDays ? month.days : month.sends, format: .number))
        }
        .chartXAxis {
            AxisMarks(values: .stride(by: .month, count: 2)) {
                AxisValueLabel(format: .dateTime.month(.abbreviated))
            }
        }
        .frame(height: 220)
    }
}
