import AVFoundation
import ImageIO
import UIKit

// No Expo import here: tests/ViewSnapshotTests.swift runs this file on a Mac, as a Catalyst program.

/// A see-through PNG of one view and everything in it.
enum ViewSnapshot {
    /// Larger than any frame a layer can be drawn on, and still safe to hold in memory.
    static let maxEdge = 4096

    /// Draws the view `width` pixels wide, whatever the density of the screen. It may be outside the window.
    ///
    /// Through its layers, not drawHierarchy(in:), which copies the pixels made for the screen.
    @MainActor
    static func draw(_ view: UIView, width: Int) throws -> CGImage {
        let size = view.bounds.size
        guard size.width > 0, size.height > 0 else {
            throw VideoCutError.snapshot("The view has no size yet")
        }
        let scale = CGFloat(width) / size.width
        let height = max(1, (size.height * scale).rounded())
        guard (1...maxEdge).contains(width), height <= CGFloat(maxEdge) else {
            throw VideoCutError.snapshot("The picture must be between 1 and \(maxEdge) pixels on each edge")
        }
        guard !hasPictureOfItsOwn(view.layer) else {
            throw VideoCutError.snapshot("The view holds a video, a blur or a GPU view, which cannot be drawn")
        }
        let restore = redraw(view.layer, at: scale)
        defer { restore() }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        format.preferredRange = .standard
        let picture = UIGraphicsImageRenderer(size: CGSize(width: CGFloat(width), height: height), format: format).image {
            $0.cgContext.interpolationQuality = .high
            $0.cgContext.scaleBy(x: scale, y: height / size.height)
            $0.cgContext.translateBy(x: -view.bounds.minX, y: -view.bounds.minY)
            view.layer.render(in: $0.cgContext)
        }
        guard let image = picture.cgImage else { throw VideoCutError.snapshot("The view could not be drawn") }
        return image
    }

    /// Makes text and shadows ready for `scale` pixels to the point. Text is otherwise drawn from the
    /// screen's pixels and blurs, and a layer's shadow is always sized in pixels. The screen never shows
    /// this: the returned closure puts everything back before the next frame.
    @MainActor
    private static func redraw(_ layer: CALayer, at scale: CGFloat) -> () -> Void {
        var restore: [() -> Void] = []
        func visit(_ layer: CALayer) {
            if layer.shadowOpacity > 0 {
                let (radius, offset) = (layer.shadowRadius, layer.shadowOffset)
                layer.shadowRadius = radius * scale
                layer.shadowOffset = CGSize(width: offset.width * scale, height: offset.height * scale)
                restore.append {
                    layer.shadowRadius = radius
                    layer.shadowOffset = offset
                }
            }
            // Only a view with a draw method can draw itself again. The rest hold a finished picture.
            let draw = #selector(UIView.draw(_:) as (UIView) -> (CGRect) -> Void)
            if let view = layer.delegate as? UIView,
               class_getInstanceMethod(type(of: view), draw) != class_getInstanceMethod(UIView.self, draw) {
                let density = layer.contentsScale
                layer.contentsScale = scale
                layer.setNeedsDisplay()
                layer.displayIfNeeded()
                restore.append {
                    layer.contentsScale = density
                    layer.setNeedsDisplay()
                }
            }
            layer.sublayers?.forEach(visit)
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        visit(layer)
        return {
            restore.forEach { $0() }
            CATransaction.commit()
        }
    }

    /// Slow for a large picture, so not for the main thread.
    static func write(_ image: CGImage, to folder: URL) throws -> URL {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let png = NSMutableData()
        guard let writer = CGImageDestinationCreateWithData(png, "public.png" as CFString, 1, nil) else {
            throw VideoCutError.snapshot("The picture could not be written")
        }
        CGImageDestinationAddImage(writer, image, nil)
        guard CGImageDestinationFinalize(writer) else { throw VideoCutError.snapshot("The picture could not be written") }
        let output = folder.appendingPathComponent("\(UUID().uuidString).png")
        do {
            try png.write(to: output, options: .atomic)
        } catch {
            throw VideoCutError.from(error)
        }
        return output
    }

    /// Whether something in the view is put on screen by the GPU or the system. It would be a hole in the picture.
    @MainActor
    private static func hasPictureOfItsOwn(_ layer: CALayer) -> Bool {
        guard !layer.isHidden, layer.opacity > 0 else { return false }
        if layer is CAMetalLayer || layer is AVPlayerLayer || layer.delegate is UIVisualEffectView { return true }
        return layer.sublayers?.contains(where: hasPictureOfItsOwn) ?? false
    }
}
