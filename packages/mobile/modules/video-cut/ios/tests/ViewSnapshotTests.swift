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

    func check(_ x: Int, _ y: Int, is want: [Int], line: UInt = #line) {
        let isNear = zip(self[x, y], want).allSatisfy { abs($0 - $1) <= 2 }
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
        testRefusals()
        try FileManager.default.removeItem(at: folder)
        print("ViewSnapshotTests passed")
    }
}
