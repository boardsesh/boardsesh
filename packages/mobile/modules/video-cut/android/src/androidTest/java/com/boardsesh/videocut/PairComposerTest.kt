@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.mediacodec.MediaCodecInfo
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import kotlin.math.abs

/**
 * Real codecs and a real OpenGL, on an emulator or a phone from Android 9 on. The videos are 2 seconds and 360p, and
 * have the number of each frame in them as five bars. Keep them small: a long encode has taken a Mac down before.
 */
class PairComposerTest {
    private val context = ApplicationProvider.getApplicationContext<android.content.Context>()
    private val folder = File(context.cacheDir, "pair-test")
    private val whole = PairRect(0.0, 0.0, 1.0, 1.0)
    private val left = PairRect(0.0, 0.0, 0.5, 1.0)
    private val right = PairRect(0.5, 0.0, 0.5, 1.0)

    @Before
    fun setUp() {
        folder.mkdirs()
    }

    @After
    fun tearDown() {
        folder.deleteRecursively()
    }

    private fun uri(file: File) = Uri.fromFile(file).toString()

    private fun side(
        video: File, place: PairRect, vararg segments: PairSegment, flipped: Boolean = false,
        keyframes: List<PairKeyframe> = emptyList()
    ) = PairSide(uri(video), whole, place, place, flipped, segments.toList(), keyframes)

    private fun request(
        seconds: Double, first: PairSide, second: PairSide, layers: List<VideoLayer> = emptyList()
    ) = PairRequest(360, 640, seconds, listOf(first, second), layers, maxBytes = null)

    /** Draws with the same canvas and encoder as an export, and what is read back is read by Android. */
    private fun film(name: String, frames: Int, draw: (Canvas, Int) -> Unit): File {
        val still = side(folder, whole, PairSegment(0.0, 1.0, 0.0, 0.0))
        val file = File(folder, name)
        val writer = PairWriter(context, file, request(frames / 30.0, still, still))
        val canvas = PairCanvas(context, writer.surface, 360, 640, writer.isTurned)
        val picture = Bitmap.createBitmap(360, 640, Bitmap.Config.ARGB_8888)
        val texture = canvas.createLayerPicture(picture)
        for (frame in 0 until frames) {
            picture.eraseColor(Color.GRAY)
            draw(Canvas(picture), frame)
            canvas.updateLayerPicture(texture, picture)
            canvas.clear()
            canvas.draw(texture, quadOf(whole, IN_PLACE, 360, 640), whole, 1.0, flipped = false, isShrunk = false)
            writer.drain()
            canvas.send(pairFrameUs(frame))
        }
        writer.finish()
        canvas.release()
        writer.release()
        return file
    }

    private val paint = Paint()

    private fun number(canvas: Canvas, frame: Int) {
        for (bar in 0 until BARS) {
            paint.color = if (frame shr bar and 1 == 1) Color.WHITE else Color.BLACK
            canvas.drawRect(360f * bar / BARS, 200f, 360f * (bar + 1) / BARS, 440f, paint)
        }
    }

    private fun numbered() = film("numbered.mp4", 60) { canvas, frame -> number(canvas, frame) }

    private fun plain(name: String, color: Int) = film(name, 60) { canvas, _ -> canvas.drawColor(color) }

    private fun compose(request: PairRequest, composer: PairComposer = PairComposer(context)): Export {
        val output = File(folder, "export.mp4")
        val progress = mutableListOf<Double>()
        val result = runBlocking { composer.compose(request, output) { progress += it } }
        assertEquals(request.seconds, result.clip.lengthUs / 1e6, 0.1)
        assertEquals(360 to 640, result.clip.width to result.clip.height)
        assertEquals(progress.sorted().distinct(), progress)
        assertEquals(1.0, progress.last(), 0.0)
        return Export(output)
    }

    private class Export(private val file: File) {
        val frames: List<Bitmap> = MediaMetadataRetriever().run {
            setDataSource(file.path)
            val count = extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)!!.toInt()
            List(count) { getFrameAtIndex(it)!! }.also { release() }
        }

        fun numbers(from: Int, to: Int, flipped: Boolean = false) = frames.map { frame ->
            (0 until BARS).sumOf { bar ->
                val place = if (flipped) BARS - 1 - bar else bar
                val x = from + (to - from) * (2 * place + 1) / (2 * BARS)
                if (Color.green(frame.getPixel(x, 320)) > 128) 1 shl bar else 0
            }
        }

        fun format(): MediaFormat = MediaExtractor().run {
            setDataSource(file.path)
            assertEquals(1, trackCount)
            getTrackFormat(0).also { release() }
        }
    }

    private fun assertColor(want: Int, got: Int, within: Int) {
        val isNear = listOf<(Int) -> Int>(Color::red, Color::green, Color::blue)
            .all { abs(it(want) - it(got)) <= within }
        assertTrue("wanted ${Integer.toHexString(want)}, got ${Integer.toHexString(got)}", isNear)
    }

    private val playHoldPlay = arrayOf(
        // Stops a frame before the one that is held.
        PairSegment(at = 0.0, seconds = 0.2, from = 0.1, to = 0.3),
        PairSegment(at = 0.2, seconds = 0.4, from = 1 / 3.0, to = 1 / 3.0),
        PairSegment(at = 0.6, seconds = 0.2, from = 1 / 3.0, to = 1 / 3.0 + 0.2),
    )
    private val shownThen = (3..8) + List(12) { 10 } + (10..15)

    @Test
    fun bothSidesShowTheFrameThatAPlayerWould() {
        val video = numbered()
        val other = PairSegment(at = 0.0, seconds = 0.8, from = 0.5, to = 1.3)
        val export = compose(
            request(0.8, side(video, left, *playHoldPlay), side(video, right, other, flipped = true))
        )
        assertEquals(shownThen, export.numbers(0, 180))
        // Five bars count to 31.
        assertEquals((15 until 39).map { it % 32 }, export.numbers(180, 360, flipped = true))
        export.format().run {
            assertEquals(MediaFormat.COLOR_STANDARD_BT709, getInteger(MediaFormat.KEY_COLOR_STANDARD))
            assertEquals(MediaFormat.COLOR_RANGE_LIMITED, getInteger(MediaFormat.KEY_COLOR_RANGE))
            assertEquals(MediaFormat.COLOR_TRANSFER_SDR_VIDEO, getInteger(MediaFormat.KEY_COLOR_TRANSFER))
        }
    }

    @Test
    fun aDecoderThatThePhoneRefusesIsReplacedByOneInSoftware() {
        val video = numbered()
        val asked = mutableListOf<Pair<Int, Boolean>>()
        val composer = PairComposer(context) { side, software ->
            asked += side to software
            if (software) inSoftware else if (side == 1) refused else MediaCodecSelector.DEFAULT
        }
        val held = side(video, right, PairSegment(0.0, 0.8, 1.0, 1.0))
        val export = compose(request(0.8, side(video, left, *playHoldPlay), held), composer)
        assertEquals(listOf(0 to false, 1 to false, 0 to false, 1 to true), asked)
        assertEquals(shownThen, export.numbers(0, 180))
        assertEquals(List(24) { 30 }, export.numbers(180, 360))
    }

    @Test
    fun bothDecodersRefusedIsAnErrorAndNotAWait() {
        val video = numbered()
        val still = PairSegment(0.0, 0.2, 0.0, 0.0)
        val composer = PairComposer(context) { _, _ -> refused }
        assertThrows(Exception::class.java) {
            compose(request(0.2, side(video, left, still), side(video, right, still)), composer)
        }
    }

    private val refused = MediaCodecSelector { mimeType, _, _ ->
        listOf(
            MediaCodecInfo.newInstance(
                "no.such.decoder", mimeType, mimeType, /* capabilities= */ null, /* hardwareAccelerated= */ true,
                /* softwareOnly= */ false, /* vendor= */ true, /* forceDisableAdaptive= */ false,
                /* forceSecure= */ false
            )
        )
    }

    @Test
    fun blendsAsAScreenDoesAndClipsAndTimesALayer() {
        val still = PairSegment(0.0, 0.2, 0.5, 0.5)
        val under = plain("under.mp4", Color.rgb(200, 60, 40))
        val over = plain("over.mp4", Color.rgb(40, 60, 160))
        val half = PairKeyframe(0.0, opacity = 0.5, x = 0.0, y = 0.0, scale = 1.0, turn = 0.0)
        val white = File(folder, "white.png").apply {
            val picture = Bitmap.createBitmap(36, 36, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
            outputStream().use { picture.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
        val mark = VideoLayer(
            uri(white), centerX = 0.5, centerY = 0.9, width = 0.2, rotationDegrees = 0.0, start = 0.1,
            end = null
        )
        val shared = side(over, whole, still, keyframes = listOf(half)).copy(clip = right)
        val frames = compose(request(0.2, side(under, whole, still), shared, listOf(mark))).frames
        // What each looks like by itself, after the same codecs.
        val alone = compose(request(0.2, side(under, left, still), side(over, right, still))).frames.last()
        val first = alone.getPixel(90, 100)
        val second = alone.getPixel(270, 100)
        fun average(part: (Int) -> Int) = (part(first) + part(second)) / 2
        for (frame in frames) {
            assertColor(first, frame.getPixel(90, 100), within = 3)
            val blend = Color.rgb(average(Color::red), average(Color::green), average(Color::blue))
            assertColor(blend, frame.getPixel(270, 100), within = 4)
        }
        assertEquals(6, frames.size)
        val whites = frames.map { Color.green(it.getPixel(180, 576)) > 220 }
        assertEquals(listOf(false, false, false, true, true, true), whites)
    }

    private companion object {
        const val BARS = 5
    }
}
