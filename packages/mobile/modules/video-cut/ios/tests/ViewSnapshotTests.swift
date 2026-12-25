import AVFoundation
import UIKit

// Compiled for Mac Catalyst together with the production files, so that UIKit draws on a Mac
// without a simulator. Checks the PNG that is written, not the picture in memory.

private func expect(_ condition: Bool, _ message: String, line: UInt = #line) {
    precondition(condition, "line \(line): \(message)")
}

private final class Bars: UIView {
    /// Black and white bars, each half a point wide. A screen with one pixel to the point shows them as grey.
    override func draw(_ rect: CGRect) {
        for bar in 0..<Int(bounds.width) {
            UIColor.white.setFill()
            UIRectFill(CGRect(x: CGFloat(bar), y: 0, width: 0.5, height: bounds.height))
            UIColor.black.setFill()
            UIRectFill(CGRect(x: CGFloat(bar) + 0.5, y: 0, width: 0.5, height: bounds.height))
        }
    }
}

private final class MetalView: UIView {
    override class var layerClass: AnyClass { CAMetalLayer.self }
}

/// Red, green, blue and alpha of a PNG, the colours not multiplied by the alpha.
private struct Picture {
    let width: Int, height: Int
    private let bytes: [UInt8]

    init(_ file: URL) throws {
        let image = UIImage(data: try Data(contentsOf: file))!.cgImage!
        (width, height) = (image.width, image.height)
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        CGContext(data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                  space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
            .draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        self.bytes = bytes
    }

    subscript(_ x: Int, _ y: Int) -> [Int] {
        let offset = (y * width + x) * 4, alpha = Int(bytes[offset + 3])
        return (0..<3).map { alpha == 0 ? 0 : (Int(bytes[offset + $0]) * 255 + alpha / 2) / alpha } + [alpha]
    }

    func check(_ x: Int, _ y: Int, is want: [Int], within limit: Int = 2, line: UInt = #line) {
        let isNear = zip(self[x, y], want).allSatisfy { abs($0 - $1) <= limit }
        expect(isNear, "\(x), \(y) is \(self[x, y]), not \(want)", line: line)
    }
}

@MainActor
private struct Scene {
    static let grey = UIColor(red: 128 / 255, green: 128 / 255, blue: 128 / 255, alpha: 1)
    static let violet = UIColor(red: 151 / 255, green: 132 / 255, blue: 1, alpha: 1)

    /// 100 x 150, far outside any window, turned and moved: none of that belongs in its picture.
    let root = UIView(frame: CGRect(x: -5000, y: 10, width: 100, height: 150))
    let bars = Bars()
    let raised = UIView()

    init() {
        add(UIView(), CGRect(x: 0, y: 0, width: 40, height: 40), Self.violet).layer.cornerRadius = 10

        // A picture in a clipping parent, as every thumbnail is.
        let clip = add(UIView(), CGRect(x: 50, y: 0, width: 40, height: 40), nil)
        clip.clipsToBounds = true
        clip.layer.cornerRadius = 10
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let photo = UIImageView(image: UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8), format: format).image {
            Self.grey.setFill()
            $0.fill(CGRect(x: 0, y: 0, width: 8, height: 8))
        })
        photo.frame = clip.bounds
        clip.addSubview(photo)

        // Opacity is that of the group: where the two overlap, the lower one does not shine through.
        let group = add(UIView(), CGRect(x: 0, y: 50, width: 40, height: 40), nil)
        group.alpha = 0.5
        add(UIView(), CGRect(x: 0, y: 0, width: 30, height: 30), Self.grey, to: group)
        add(UIView(), CGRect(x: 10, y: 10, width: 30, height: 30), Self.violet, to: group)

        add(raised, CGRect(x: 55, y: 55, width: 20, height: 20), .white)
        raised.layer.shadowColor = UIColor.black.cgColor
        raised.layer.shadowOpacity = 1
        raised.layer.shadowRadius = 0
        raised.layer.shadowOffset = CGSize(width: 0, height: 5)

        add(bars, CGRect(x: 0, y: 100, width: 40, height: 20), nil)
        root.transform = CGAffineTransform(rotationAngle: 0.4)
    }

    @discardableResult
    func add<View: UIView>(_ view: View, _ frame: CGRect, _ colour: UIColor?, to parent: UIView? = nil) -> View {
        view.frame = frame
        view.backgroundColor = colour
        (parent ?? root).addSubview(view)
        return view
    }

    func picture(width: Int, in folder: URL) throws -> Picture {
        try Picture(try ViewSnapshot.write(try ViewSnapshot.draw(root, width: width), to: folder))
    }
}

@MainActor
private func testPicture(in folder: URL) throws {
    let scene = Scene()
    let density = scene.bars.layer.contentsScale
    for scale in [1, 4, 10] {
        let picture = try scene.picture(width: 100 * scale, in: folder)
        expect(picture.width == 100 * scale && picture.height == 150 * scale, "\(picture.width) x \(picture.height)")
        func at(_ x: Double, _ y: Double, _ want: [Int], line: UInt = #line) {
            picture.check(Int(x * Double(scale)), Int(y * Double(scale)), is: want, line: line)
        }
        at(20, 20, [151, 132, 255, 255])
        at(0, 0, [0, 0, 0, 0])
        at(70, 20, [128, 128, 128, 255])
        at(50, 0, [0, 0, 0, 0])
        at(5, 55, [128, 128, 128, 128])
        at(20, 70, [151, 132, 255, 128])
        at(65, 65, [255, 255, 255, 255])
        // The shadow is five points tall at any size.
        at(65, 78, [0, 0, 0, 255])
        at(65, 82, [0, 0, 0, 0])
        at(95, 140, [0, 0, 0, 0])
        if scale > 1 {
            at(10.1, 110, [255, 255, 255, 255])
            at(10.75, 110, [0, 0, 0, 255])
        }
    }
    expect(scene.bars.layer.contentsScale == density, "the view keeps the density of the snapshot")
    expect(scene.raised.layer.shadowOffset.height == 5, "the view keeps the shadow of the snapshot")

    scene.root.alpha = 0.5
    try scene.picture(width: 400, in: folder).check(80, 80, is: [151, 132, 255, 128])
}

/// A view as React Native builds it in RCTViewComponentView.mm: its background, border and shadows are
/// layers that come after its children, and zPosition puts them at the back.
@MainActor
private func reactView(_ frame: CGRect, border: CGFloat, shadow: (CGRect) -> CALayer) -> UIView {
    let view = UIView(frame: frame)
    let child = UIView(frame: view.bounds.insetBy(dx: 10, dy: 10))
    child.backgroundColor = Scene.grey
    view.addSubview(child)
    let (background, edge) = (CALayer(), CALayer())
    background.backgroundColor = Scene.violet.cgColor
    edge.borderWidth = border
    edge.borderColor = UIColor.white.cgColor
    for (layer, depth) in [(background, -1024), (edge, -1023), (shadow(view.bounds), -1023)] as [(CALayer, CGFloat)] {
        layer.frame = view.bounds
        layer.zPosition = depth
        view.layer.addSublayer(layer)
    }
    return view
}

/// A black `boxShadow` as in RCTBoxShadow.mm: no content, only an outline, and a mask for where it may show.
private func boxShadow(_ box: CGRect, by offset: CGFloat, blur: CGFloat = 0, inset: Bool = false) -> CALayer {
    let (shadow, mask, outline, visible) = (CALayer(), CAShapeLayer(), CGMutablePath(), CGMutablePath())
    let shape = box.offsetBy(dx: offset, dy: 0)
    if inset {
        outline.addRect(box.insetBy(dx: -blur, dy: -blur))
        outline.addPath(UIBezierPath(rect: shape).reversing().cgPath)
    } else {
        outline.addRect(shape)
        visible.addRect(shape.insetBy(dx: -2 * (blur + 1), dy: -2 * (blur + 1)))
        mask.fillRule = .evenOdd
    }
    visible.addRect(box)
    mask.path = visible
    shadow.mask = mask
    shadow.shadowPath = outline
    shadow.shadowColor = UIColor.black.cgColor
    shadow.shadowOpacity = 1
    shadow.shadowOffset = .zero
    shadow.shadowRadius = blur / 2
    return shadow
}

@MainActor
private func testReactNativeViews(in folder: URL) throws {
    let root = UIView(frame: CGRect(x: -5000, y: 0, width: 100, height: 270))
    let hard = reactView(CGRect(x: 10, y: 10, width: 60, height: 40), border: 2) { boxShadow($0, by: 8) }
    let soft = reactView(CGRect(x: 10, y: 60, width: 60, height: 40), border: 0) { boxShadow($0, by: 10, blur: 12) }
    let inner = reactView(CGRect(x: 10, y: 110, width: 60, height: 30), border: 0) { boxShadow($0, by: 6, inset: true) }
    // Drawn twice as large as it is laid out, and turned: its right side is at the bottom.
    let turned = reactView(CGRect(x: 35, y: 160, width: 30, height: 40), border: 0) { boxShadow($0, by: 4.5) }
    turned.transform = CGAffineTransform(rotationAngle: .pi / 2).scaledBy(x: 2, y: 2)
    // Only its last 10.3 points are in the picture.
    let cropped = reactView(CGRect(x: -1000, y: 230, width: 1010.3, height: 30), border: 0) { boxShadow($0, by: 8) }
    let views = [hard, soft, inner, turned, cropped]
    views.forEach(root.addSubview)
    let layers = views.map { $0.layer.sublayers! }

    let (grey, violet, white, clear) = ([128, 128, 128, 255], [151, 132, 255, 255], [255, 255, 255, 255], [0, 0, 0, 0])
    func black(_ alpha: Int) -> [Int] { [0, 0, 0, alpha] }
    for scale in [1, 4, 15] {
        let picture = try Picture(try ViewSnapshot.write(try ViewSnapshot.draw(root, width: 100 * scale), to: folder))
        for (x, y, want) in [
            (40, 30, grey), (15, 30, violet), (11, 30, white), (74, 30, black(255)), (80, 30, clear), (74, 8, clear),
            // Half of a soft shadow is left at its outline, and 16 % one blur radius of 6 further out.
            (40, 80, grey), (15, 80, violet), (80, 80, black(128)), (86, 80, black(40)), (74, 80, black(214)),
            (40, 125, grey), (13, 125, black(255)), (18, 125, violet), (68, 125, violet), (74, 125, clear),
            (50, 180, grey), (50, 160, violet), (50, 212, black(255)), (50, 218, black(255)), (50, 220, clear), (94, 180, clear),
            (5, 245, violet), (12, 245, black(255)), (16, 245, black(255)), (20, 245, clear),
        ] {
            // The middle of the pixel is up to half a point further out, where a soft shadow is weaker.
            picture.check(x * scale, y * scale, is: want, within: [0, 255].contains(want[3]) ? 2 : 12)
        }
    }
    expect(views.map { $0.layer.sublayers! } == layers, "the views keep the layers of the snapshot")
    for shadow in layers.compactMap(\.last) {
        expect(shadow.shadowOpacity == 1 && shadow.sublayers == nil, "a shadow keeps what the snapshot did to it")
    }
}

/// The caller must not hear that the video is at fault.
@MainActor
private func testWriteError(in folder: URL) throws {
    let picture = try ViewSnapshot.draw(Scene().root, width: 100)
    let file = folder.appendingPathComponent("a file, not a folder")
    try Data([1]).write(to: file)
    do {
        _ = try ViewSnapshot.write(picture, to: file)
        expect(false, "a picture was written into a file")
    } catch {
        expect((error as? VideoCutError)?.code == "ERR_SNAPSHOT", "a failed write gave \(error)")
    }
}

@MainActor
private func testRefusals() {
    func code(_ view: UIView, width: Int = 100) -> String {
        do {
            _ = try ViewSnapshot.draw(view, width: width)
            return "none"
        } catch {
            return (error as? VideoCutError)?.code ?? "\(error)"
        }
    }
    func holding(_ child: UIView) -> UIView {
        let parent = UIView(frame: CGRect(x: 0, y: 0, width: 10, height: 10))
        child.frame = parent.bounds
        parent.addSubview(child)
        return parent
    }
    let video = UIView()
    video.layer.addSublayer(AVPlayerLayer())
    let hidden = MetalView()
    hidden.isHidden = true
    for (view, want) in [
        (UIView(), "ERR_SNAPSHOT"), (UIView(frame: CGRect(x: 0, y: 0, width: 10, height: 0)), "ERR_SNAPSHOT"),
        (holding(MetalView()), "ERR_SNAPSHOT"), (holding(video), "ERR_SNAPSHOT"),
        (holding(UIVisualEffectView(effect: UIBlurEffect(style: .dark))), "ERR_SNAPSHOT"),
        (holding(hidden), "none"), (holding(UIView()), "none"),
    ] {
        expect(code(view) == want, "\(view.subviews) gave \(code(view))")
    }
    for width in [0, -1, ViewSnapshot.maxEdge + 1] {
        expect(code(holding(UIView()), width: width) == "ERR_SNAPSHOT", "\(width) wide gave no error")
    }
    let tall = UIView(frame: CGRect(x: 0, y: 0, width: 10, height: 1000))
    expect(code(tall) == "ERR_SNAPSHOT", "a picture of 10000 high gave no error")
}

@main
private struct ViewSnapshotTests {
    @MainActor
    static func main() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("view-snapshot-\(UUID().uuidString)")
        try testPicture(in: folder)
        try testReactNativeViews(in: folder)
        try testWriteError(in: folder)
        testRefusals()
        try FileManager.default.removeItem(at: folder)
        print("ViewSnapshotTests passed")
    }
}
