package com.boardsesh.attemptstorage

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import org.tensorflow.lite.DataType
import org.tensorflow.lite.Interpreter
import java.io.Closeable
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel

/** One CPU interpreter for a movie, including reflected and earlier passes. No inter-frame tracking. */
internal class PoseReader(context: Context, width: Int, height: Int) : Closeable {
    private val shape = PoseInput(width, height)
    private val picture = Bitmap.createBitmap(shape.columns, shape.rows, Bitmap.Config.ARGB_8888)
    private val canvas = Canvas(picture)
    private val area = RectF(0f, 0f, shape.pictureWidth, shape.pictureHeight)
    private val filter = Paint(Paint.FILTER_BITMAP_FLAG)
    private val pixels = IntArray(shape.rows * shape.columns)
    private val input = ByteBuffer.allocateDirect(pixels.size * 3).order(ByteOrder.nativeOrder())
    private val output = Array(1) { Array(6) { FloatArray(56) } }
    private val interpreter = inference {
        val model = context.assets.openFd("movenet-multipose.tflite").use { asset ->
            FileInputStream(asset.fileDescriptor).channel.use { file ->
                file.map(FileChannel.MapMode.READ_ONLY, asset.startOffset, asset.declaredLength)
            }
        }
        Interpreter(model, Interpreter.Options().setNumThreads(2)).also {
            try {
                it.resizeInput(0, intArrayOf(1, shape.rows, shape.columns, 3))
                it.allocateTensors()
                check(it.getInputTensor(0).dataType() == DataType.UINT8)
            } catch (failure: Throwable) {
                it.close()
                throw failure
            }
        }
    }

    fun read(frame: Bitmap, time: Double, reflected: Boolean, legs: Boolean): PoseFrame {
        canvas.save()
        if (reflected) canvas.scale(-1f, 1f, area.width() / 2, 0f)
        canvas.drawBitmap(frame, null, area, filter)
        canvas.restore()
        picture.getPixels(pixels, 0, shape.columns, 0, 0, shape.columns, shape.rows)
        input.rewind()
        for (pixel in pixels) {
            input.put((pixel shr 16).toByte())
            input.put((pixel shr 8).toByte())
            input.put(pixel.toByte())
        }
        input.rewind()
        inference { interpreter.run(input, output) }
        return shape.read(output[0], time, legs)
    }

    private inline fun <T> inference(run: () -> T): T = try {
        run()
    } catch (_: Exception) {
        // A model interruption pauses the batch. A video that can't be decoded skips just that video.
        throw ScanInterrupted()
    }

    override fun close() {
        picture.recycle()
        interpreter.close()
    }
}
