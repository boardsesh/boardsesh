package com.boardsesh.videocut

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorSpace
import android.graphics.Paint
import android.graphics.RectF
import android.os.Build
import android.util.LruCache
import java.io.File
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Paints all layers on screen at one moment into one see-through picture as large as the frame.
 *
 * media3 can take a picture per layer, but only 15 of them, and it would place, turn and shrink them
 * with a single bilinear sample per pixel. This way twenty full-size layers cost each frame as much
 * as one does.
 */
internal class LayerPainter(
    private val layers: List<VideoLayer>, private var frameWidth: Int, private var frameHeight: Int, roots: List<File>
) {
    /** Decoded pictures kept between paintings. What doesn't fit is decoded again. */
    private val decoded = object : LruCache<Drawn, Bitmap>(memoryLimit()) {
        override fun sizeOf(key: Drawn, value: Bitmap) = value.allocationByteCount
    }
    private val checked = HashMap<String, File>()
    private val files = layers.mapIndexed { index, layer ->
        checked.getOrPut(layer.imageUri) {
            runCatching { localFile(layer.imageUri, roots) }.getOrNull()?.takeIf(::isWholePng) ?: throw layerError(index)
        }
    }
    private var isClosed = false

    /** media3 knows the exact size only once it has read the video. */
    @Synchronized
    fun setFrame(width: Int, height: Int) {
        if (width == frameWidth && height == frameHeight) return
        frameWidth = width
        frameHeight = height
        decoded.evictAll()
    }

    fun shownAt(timeUs: Long): List<Int> = layers.indices.filter { layers[it].isShown(timeUs) }

    /** `onto` must be as large as the frame, and its colours are not multiplied by their alpha afterwards. */
    @Synchronized
    fun paint(shown: List<Int>, onto: Bitmap) {
        check(!isClosed) { "The cut has ended" }
        onto.isPremultiplied = true
        onto.eraseColor(Color.TRANSPARENT)
        val canvas = Canvas(onto)
        val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
        for (index in shown) {
            val layer = layers[index]
            val picture = picture(index)
            if (layer.coversFrame) canvas.drawColor(Color.BLACK)
            val width = if (layer.coversFrame) {
                min(frameWidth.toFloat(), frameHeight.toFloat() * picture.width / picture.height)
            } else {
                drawnWidth(layer)
            }
            val height = width * picture.height / picture.width
            canvas.save()
            canvas.translate((layer.centerX * frameWidth).toFloat(), (layer.centerY * frameHeight).toFloat())
            canvas.rotate(layer.rotationDegrees.toFloat())
            canvas.drawBitmap(picture, null, RectF(-width / 2, -height / 2, width / 2, height / 2), paint)
            canvas.restore()
        }
        divideByAlpha(onto)
    }

    /** Frees the pictures. A frame still being painted finishes first, a later one fails. */
    @Synchronized
    fun close() {
        isClosed = true
        val pictures = decoded.snapshot().values
        decoded.evictAll()
        pictures.forEach(Bitmap::recycle)
    }

    private fun drawnWidth(layer: VideoLayer) = max(1f, (frameWidth * layer.width).roundToInt().toFloat())

    /** The picture of one layer, no larger than it is drawn. */
    @Synchronized
    fun picture(index: Int): Bitmap {
        val drawn = Drawn(files[index], drawnWidth(layers[index]))
        decoded.get(drawn)?.let { return it }
        return (decode(drawn.file, drawn.width) ?: throw layerError(index)).also { decoded.put(drawn, it) }
    }

    /** A picture that moves is many layers, and they share one decoded picture. */
    private data class Drawn(val file: File, val width: Float)

    private companion object {
        /** No picture is decoded larger than this, however far a layer sticks out of the frame. */
        const val MAX_DECODED_EDGE = 3840f

        /** The largest picture `snapshotView` makes. */
        const val MAX_READ_EDGE = 4096

        /** Eight full frames, or less on a phone that gives an app little memory. */
        fun memoryLimit() = min(8L * 1080 * 1920 * 4, Runtime.getRuntime().maxMemory() / 4).toInt()

        fun decode(file: File, drawnWidth: Float): Bitmap? {
            val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.path, options)
            val (width, height) = options.outWidth to options.outHeight
            if (width <= 0 || height <= 0) return null
            val drawnHeight = drawnWidth * height / width
            val scale = min(1f, MAX_DECODED_EDGE / max(drawnWidth, drawnHeight)) * drawnWidth / width
            options.inJustDecodeBounds = false
            // Skips whole rows and columns, so only for a picture too large to hold.
            options.inSampleSize = 1
            while (max(width, height) / options.inSampleSize > MAX_READ_EDGE) options.inSampleSize *= 2
            options.inPreferredConfig = Bitmap.Config.ARGB_8888
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                options.inPreferredColorSpace = ColorSpace.get(ColorSpace.Named.SRGB)
            }
            var picture = BitmapFactory.decodeFile(file.path, options) ?: return null
            val (toWidth, toHeight) = max(1, (width * scale).roundToInt()) to max(1, (height * scale).roundToInt())
            // By at most half each time: more would skip pixels, as one sample reads only four.
            while (picture.width > toWidth || picture.height > toHeight) {
                val smaller = Bitmap.createScaledBitmap(
                    picture, max(toWidth, (picture.width + 1) / 2), max(toHeight, (picture.height + 1) / 2), true
                )
                picture.recycle()
                picture = smaller
            }
            return picture
        }

        /**
         * media3 mixes a bitmap as if its colours were not yet multiplied by their alpha, but Android
         * always draws multiplied ones. Left alone, every half see-through edge would come out too dark.
         */
        fun divideByAlpha(picture: Bitmap) {
            val rows = 64
            val pixels = IntArray(picture.width * rows)
            for (top in 0 until picture.height step rows) {
                val height = min(rows, picture.height - top)
                picture.isPremultiplied = true
                picture.getPixels(pixels, 0, picture.width, 0, top, picture.width, height)
                picture.isPremultiplied = false
                picture.setPixels(pixels, 0, picture.width, 0, top, picture.width, height)
            }
        }
    }
}
