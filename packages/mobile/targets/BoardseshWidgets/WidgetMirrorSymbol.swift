// Match the app's mirror/filled-mirror glyph. Circular arrows read as refresh.
enum WidgetMirrorSymbol {
    static func name(mirrored: Bool) -> String {
        mirrored
            ? "arrow.left.and.right.righttriangle.left.righttriangle.right.fill"
            : "arrow.left.and.right.righttriangle.left.righttriangle.right"
    }
}
