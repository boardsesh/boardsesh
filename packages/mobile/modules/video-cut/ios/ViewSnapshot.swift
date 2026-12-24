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
        let picture = seeThroughCanvas(CGSize(width: CGFloat(width), height: height)).image {
            $0.cgContext.interpolationQuality = .high
            $0.cgContext.scaleBy(x: scale, y: height / size.height)
            $0.cgContext.translateBy(x: -view.bounds.minX, y: -view.bounds.minY)
            view.layer.render(in: $0.cgContext)
        }
        guard let image = picture.cgImage else { throw VideoCutError.snapshot("The view could not be drawn") }
        return image
    }

    /// One point is one pixel, whatever the screen.
    private static func seeThroughCanvas(_ size: CGSize) -> UIGraphicsImageRenderer {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        format.preferredRange = .standard
        return UIGraphicsImageRenderer(size: size, format: format)
    }

    /// Makes the layers draw in `render(in:)` as they do on screen, with `scale` pixels to the point.
    /// It draws text from the screen's pixels, sizes a layer's shadow in pixels, goes by the order of
    /// `sublayers` alone, and leaves out a shadow with nothing to cast it. The screen never shows this:
    /// the returned closure puts everything back before the next frame.
    @MainActor
    private static func redraw(_ root: CALayer, at scale: CGFloat) -> () -> Void {
        var restore: [() -> Void] = []
        func visit(_ layer: CALayer) {
            // React Native adds the background and the border of a view after its children, and puts
            // them at the back with zPosition.
            let sublayers = layer.sublayers ?? []
            let ordered = sublayers.sorted { $0.zPosition < $1.zPosition }
            if ordered != sublayers {
                layer.sublayers = ordered
                restore.append { layer.sublayers = sublayers }
            }
            if layer.shadowOpacity > 0, holdsOnlyShadow(layer) {
                let (opacity, picture) = (layer.shadowOpacity, pictureOfShadow(layer, in: root, at: scale))
                layer.shadowOpacity = 0
                picture.map(layer.addSublayer)
                restore.append {
                    layer.shadowOpacity = opacity
                    picture?.removeFromSuperlayer()
                }
            } else if layer.shadowOpacity > 0 {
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
        visit(root)
        return {
            restore.forEach { $0() }
            CATransaction.commit()
        }
    }

    /// React Native's `boxShadow`: a layer with the outline of a shadow and nothing in it.
    private static func holdsOnlyShadow(_ layer: CALayer) -> Bool {
        type(of: layer) == CALayer.self && layer.delegate == nil && layer.shadowPath != nil
            && layer.contents == nil && layer.backgroundColor == nil && (layer.sublayers ?? []).isEmpty
    }

    /// The part of the shadow that `root` shows, for a picture with `scale` pixels to the point.
    private static func pictureOfShadow(_ layer: CALayer, in root: CALayer, at scale: CGFloat) -> CALayer? {
        guard let path = layer.shadowPath, let colour = layer.shadowColor else { return nil }
        // A view in between can be drawn larger or smaller than it is laid out.
        let (here, there) = (root.convert(CGPoint.zero, from: layer), root.convert(CGPoint(x: 1, y: 0), from: layer))
        // A soft shadow loses nothing with fewer pixels, and a wide blur takes seconds with all of them.
        let density = min(scale * hypot(there.x - here.x, there.y - here.y), 32 / layer.shadowRadius)
        let offset = layer.shadowOffset
        let shape = path.boundingBoxOfPath.offsetBy(dx: offset.width, dy: offset.height)
        let reach = 3 * layer.shadowRadius + 1
        let area = shape.insetBy(dx: -reach, dy: -reach).intersection(layer.convert(root.bounds, from: root))
        let size = CGSize(width: (area.width * density).rounded(.up), height: (area.height * density).rounded(.up))
        guard size.width >= 1, size.height >= 1 else { return nil }
        let picture = seeThroughCanvas(size).image {
            let canvas = $0.cgContext
            let (across, down) = (size.width / area.width, size.height / area.height)
            // The shape itself stays left of the picture, so that only its shadow is in it.
            let aside = shape.maxX - area.minX + 1
            // In pixels, as no scale of the canvas applies to a shadow.
            canvas.setShadow(
                offset: CGSize(width: aside * across, height: 0), blur: 2 * layer.shadowRadius * density,
                color: colour.copy(alpha: colour.alpha * CGFloat(layer.shadowOpacity)))
            canvas.scaleBy(x: across, y: down)
            canvas.translateBy(x: offset.width - area.minX - aside, y: offset.height - area.minY)
            canvas.addPath(path)
            canvas.fillPath()
        }
        let shadow = CALayer()
        shadow.frame = area
        shadow.contents = picture.cgImage
        return shadow
    }

    /// Slow for a large picture, so not for the main thread.
    static func write(_ image: CGImage, to folder: URL) throws -> URL {
        let png = NSMutableData()
        guard let writer = CGImageDestinationCreateWithData(png, "public.png" as CFString, 1, nil) else {
            throw VideoCutError.snapshot("The picture could not be written")
        }
        CGImageDestinationAddImage(writer, image, nil)
        guard CGImageDestinationFinalize(writer) else { throw VideoCutError.snapshot("The picture could not be written") }
        let output = folder.appendingPathComponent("\(UUID().uuidString).png")
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try png.write(to: output, options: .atomic)
        } catch {
            throw VideoCutError.from(error, else: VideoCutError.snapshot)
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
