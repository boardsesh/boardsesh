package com.boardsesh.videocut

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Outline
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.PorterDuff
import android.graphics.Rect
import android.graphics.RectF
import android.media.Image
import android.media.ImageReader
import android.os.Handler
import android.os.Looper
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import kotlin.math.max
import kotlin.math.roundToInt

internal fun snapshotError(message: String) = VideoCutException("ERR_SNAPSHOT", message)

/**
 * A see-through picture of one view and everything in it, `width` pixels wide whatever the density of
 * the screen. It may be mounted outside the window. Only for the main thread.
 *
 * Through a canvas that the GPU draws, as on screen. A canvas on a bitmap refuses the hardware bitmaps
 * that expo-image shows, and ignores the clip that rounds a picture's corners.
 */
internal suspend fun drawView(view: View, width: Int): Bitmap {
    if (!view.isLaidOut || view.width <= 0 || view.height <= 0) throw snapshotError("The view has no size yet")
    val scale = width.toFloat() / view.width
    val height = max(1, (view.height * scale).roundToInt())
    if (width !in 1..MAX_EDGE || height > MAX_EDGE) {
        throw snapshotError("The picture must be between 1 and $MAX_EDGE pixels on each edge")
    }
    if (view.hasPictureOfItsOwn()) {
        throw snapshotError("The view holds a video or a GPU view, which cannot be drawn")
    }
    val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 1)
    try {
        val drawn = CompletableDeferred<Unit>()
        reader.setOnImageAvailableListener({ drawn.complete(Unit) }, Handler(Looper.getMainLooper()))
        val canvas = reader.surface.lockHardwareCanvas()
        try {
            canvas.drawColor(0, PorterDuff.Mode.CLEAR)
            canvas.scale(scale, height.toFloat() / view.height)
            canvas.drawWhole(view)
        } finally {
            reader.surface.unlockCanvasAndPost(canvas)
        }
        withTimeoutOrNull(TIMEOUT_MS) { drawn.await() } ?: throw snapshotError("The view was not drawn in time")
        return reader.acquireNextImage()?.use(Image::toBitmap) ?: throw snapshotError("The view could not be drawn")
    } finally {
        reader.close()
    }
}

internal fun Bitmap.writePng(output: File) {
    output.parentFile?.mkdirs()
    output.outputStream().use { file ->
        if (!compress(Bitmap.CompressFormat.PNG, 100, file)) throw snapshotError("The picture could not be written")
    }
}

/** `View.draw` leaves out what a parent normally applies: the view's own opacity, scroll and rounded clip. */
private fun Canvas.drawWhole(view: View) {
    saveLayerAlpha(0f, 0f, view.width.toFloat(), view.height.toFloat(), (view.alpha * 255).roundToInt())
    if (view.clipToOutline) {
        val outline = Outline().also { view.outlineProvider?.getOutline(view, it) }
        val rounded = Rect()
        if (outline.getRect(rounded)) {
            clipPath(Path().apply { addRoundRect(RectF(rounded), outline.radius, outline.radius, Path.Direction.CW) })
        }
    }
    translate(-view.scrollX.toFloat(), -view.scrollY.toFloat())
    view.draw(this)
    restore()
}

/** Whether something in the view is put on screen by its own surface. It would be a hole in the picture. */
private fun View.hasPictureOfItsOwn(): Boolean {
    if (visibility != View.VISIBLE || alpha == 0f) return false
    if (this is SurfaceView || this is TextureView) return true
    return this is ViewGroup && (0 until childCount).any { getChildAt(it).hasPictureOfItsOwn() }
}

private fun Image.toBitmap(): Bitmap {
    val plane = planes[0]
    // A row can be longer than the picture.
    val wide = Bitmap.createBitmap(plane.rowStride / plane.pixelStride, height, Bitmap.Config.ARGB_8888)
    wide.copyPixelsFromBuffer(plane.buffer)
    return if (wide.width == width) wide else Bitmap.createBitmap(wide, 0, 0, width, height).also { wide.recycle() }
}

/** Larger than any frame a layer can be drawn on, and still safe to hold in memory. */
private const val MAX_EDGE = 4096
private const val TIMEOUT_MS = 5_000L
