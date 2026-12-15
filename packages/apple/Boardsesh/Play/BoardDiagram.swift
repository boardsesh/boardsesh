import SwiftUI

extension BoardRole {
    var name: String {
        switch self {
        case .start: String(localized: "Start")
        case .hand: String(localized: "Hand")
        case .finish: String(localized: "Finish")
        case .foot: String(localized: "Foot")
        }
    }

    var symbol: String {
        switch self {
        case .start: "triangle.fill"
        case .hand: "circle.fill"
        case .finish: "square.fill"
        case .foot: "arrowtriangle.down.fill"
        }
    }

    func color(on board: BoardConfig) -> Color {
        switch self {
        case .start: .green
        case .hand: Color(red: 0.30, green: 0.96, blue: 0.99)
        case .finish: board.boardName == "kilter" ? .pink : .red
        case .foot: board.boardName == "kilter" ? .orange : .purple
        }
    }

    func path(in rect: CGRect) -> Path {
        switch self {
        case .hand: return Path(ellipseIn: rect)
        case .finish: return Path(roundedRect: rect, cornerRadius: rect.width / 6)
        case .start, .foot:
            let base = self == .start ? rect.maxY : rect.minY
            var triangle = Path()
            triangle.move(to: CGPoint(x: rect.midX, y: self == .start ? rect.minY : rect.maxY))
            triangle.addLine(to: CGPoint(x: rect.minX, y: base))
            triangle.addLine(to: CGPoint(x: rect.maxX, y: base))
            triangle.closeSubpath()
            return triangle
        }
    }
}

struct BoardDiagram: View {
    let climb: Climb

    var body: some View {
        HoldMap(
            board: climb.board, geometry: BoardGeometry(board: climb.board),
            codes: BoardFrames.decode(climb.frames).first ?? [:], mirrored: climb.mirrored
        )
    }
}

/// Physical positions stay fixed when the interface changes text direction or size.
struct HoldMap: View {
    let board: BoardConfig
    let geometry: BoardGeometry
    let codes: [Int: Int]
    var mirrored = false
    var showArt = false
    var onSelect: ((BoardHold) -> Void)?

    private func role(_ hold: BoardHold) -> BoardRole? {
        let source = mirrored && geometry.canMirror ? hold.mirrorID ?? hold.id : hold.id
        return codes[source].flatMap { BoardRole(code: $0, board: board) }
    }

    private func point(_ hold: BoardHold, in size: CGSize) -> CGPoint {
        CGPoint(x: hold.x * size.width, y: hold.y * size.height)
    }

    private func nearest(to point: CGPoint, size: CGSize) -> BoardHold? {
        func distance(_ hold: BoardHold) -> CGFloat {
            let center = self.point(hold, in: size)
            return hypot(center.x - point.x, center.y - point.y)
        }
        guard let hold = geometry.holds.min(by: { distance($0) < distance($1) }),
              distance(hold) < 22 else { return nil }
        return hold
    }

    private var summary: String {
        let counts = Dictionary(grouping: geometry.holds.compactMap(role), by: { $0 })
        return BoardRole.allCases.compactMap { role in
            counts[role].map { "\(role.name) \($0.count)" }
        }.joined(separator: ", ")
    }

    private func drawGridLabels(in context: GraphicsContext, size: CGSize) {
        let rows = board.layoutId >= 6 ? 12 : 18
        let type = Font.system(size: min(14, size.width / 28), weight: .medium, design: .rounded)
        for (index, letter) in "ABCDEFGHIJK".enumerated() {
            let label = Text(verbatim: String(letter)).font(type).foregroundStyle(.white)
            let center = CGPoint(x: size.width * CGFloat(index + 1) / 12, y: size.height * 0.018)
            context.draw(label, at: center)
        }
        for row in 1...rows {
            let label = Text(verbatim: String(row)).font(type).foregroundStyle(.white)
            let center = CGPoint(x: size.width * 0.028, y: size.height * CGFloat(rows + 1 - row) / CGFloat(rows + 1))
            context.draw(label, at: center)
        }
    }

    var body: some View {
        GeometryReader { proxy in
            Canvas { context, size in
                if showArt && board.boardName == "moonboard" { drawGridLabels(in: context, size: size) }
                let radius = size.width / (board.boardName == "moonboard" ? 29 : 55)
                var unlit = Path()
                for hold in geometry.holds {
                    let center = point(hold, in: size)
                    unlit.addEllipse(in: CGRect(origin: center, size: .zero).insetBy(dx: -radius * 0.47, dy: -radius * 0.47))
                }
                context.fill(unlit, with: .color(.white.opacity(0.24)))
                for hold in geometry.holds {
                    guard let role = role(hold) else { continue }
                    let rect = CGRect(origin: point(hold, in: size), size: .zero).insetBy(dx: -radius, dy: -radius)
                    let mark = role.path(in: rect)
                    context.stroke(mark, with: .color(.black), lineWidth: radius * 0.35)
                    context.fill(mark, with: .color(role.color(on: board)))
                }
            }
            .background {
                if showArt {
                    ZStack {
                        ForEach(geometry.imageURLs, id: \.self) { url in
                            AsyncImage(url: url) { image in
                                image.resizable().opacity(0.58)
                            } placeholder: {
                                Color.clear
                            }
                        }
                    }
                    .clipShape(.rect(cornerRadius: 16))
                    .allowsHitTesting(false)
                }
            }
            .contentShape(Rectangle())
            .onTapGesture { location in
                guard let onSelect, let hold = nearest(to: location, size: proxy.size) else { return }
                onSelect(hold)
            }
            .allowsHitTesting(onSelect != nil)
        }
        .aspectRatio(geometry.aspectRatio, contentMode: .fit)
        .background(Color(white: 0.105).gradient, in: RoundedRectangle(cornerRadius: 16))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Board")
        .accessibilityValue(summary)
    }
}

struct HoldLegend: View {
    let board: BoardConfig
    let geometry: BoardGeometry
    let codes: [Int: Int]

    var body: some View {
        let groups = Dictionary(grouping: geometry.holds.filter { codes[$0.id] != nil }) { hold in
            codes[hold.id].flatMap { BoardRole(code: $0, board: board) }
        }
        VStack(alignment: .leading, spacing: 8) {
            ForEach(BoardRole.allCases) { role in
                if let matches = groups[role] {
                    HStack {
                        Label(role.name, systemImage: role.symbol)
                        Spacer()
                        if board.boardName == "moonboard" {
                            Text(matches.map(\.moonCoordinate).joined(separator: "  "))
                                .multilineTextAlignment(.trailing)
                        } else {
                            Text(matches.count, format: .number)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            if groups.values.reduce(0, { $0 + $1.count }) < codes.count || groups[nil] != nil {
                Label("Some holds are missing from this layout.", systemImage: "exclamationmark.triangle")
                    .foregroundStyle(.secondary)
            }
        }
        .font(.subheadline)
        .monospacedDigit()
    }
}
