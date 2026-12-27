@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.media.metrics.LogSessionId
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.opengl.EGL14
import android.os.Handler
import android.os.HandlerThread
import android.view.Surface
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.util.GlUtil
import androidx.media3.common.util.MediaFormatUtil
import androidx.media3.common.util.UnstableApi
import androidx.media3.decoder.DecoderInputBuffer
import androidx.media3.exoplayer.mediacodec.MediaCodecInfo
import androidx.media3.muxer.BufferInfo
import androidx.media3.muxer.FragmentedMp4Muxer
import androidx.media3.transformer.Codec
import androidx.media3.transformer.DefaultDecoderFactory
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer
import java.nio.channels.Channels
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
            if (!software && side == 1) refused else phoneDecoders(context, software)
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

    private val refused = DefaultDecoderFactory.Builder(context).setMediaCodecSelector { mimeType, _, _ ->
        listOf(
            MediaCodecInfo.newInstance(
                "no.such.decoder", mimeType, mimeType, /* capabilities= */ null, /* hardwareAccelerated= */ true,
                /* softwareOnly= */ false, /* vendor= */ true, /* forceDisableAdaptive= */ false,
                /* forceSecure= */ false
            )
        )
    }.build()

    /** Gives `frames` frames and then nothing. */
    private class Stalling(private val decoder: Codec, private var frames: Int) : Codec by decoder {
        override fun getMaxPendingFrameCount() = decoder.maxPendingFrameCount
        override fun getOutputBufferInfo() = if (frames > 0) decoder.outputBufferInfo else null
        override fun releaseOutputBuffer(render: Boolean) = decoder.releaseOutputBuffer(render).also { frames-- }
    }

    private fun decodersThat(change: (Codec) -> Codec) = phoneDecoders(context, software = false).let { real ->
        object : Codec.DecoderFactory by real {
            override fun createForVideoDecoding(
                format: Format, surface: Surface, toSdr: Boolean, session: LogSessionId?
            ) = change(real.createForVideoDecoding(format, surface, toSdr, session))
        }
    }

    @Test
    fun eitherSideStartsOverInSoftwareOnceWhenItsDecoderStalls() {
        val video = numbered()
        val asked = mutableListOf<Pair<Int, Boolean>>()
        // The first one stops halfway, and with that one replaced the second one does.
        val composer = PairComposer(context, decoderStallsAfterMs = 3_000) { side, software ->
            asked += side to software
            if (software) phoneDecoders(context, true) else decodersThat { Stalling(it, frames = 10 + 8 * side) }
        }
        val other = side(video, right, PairSegment(0.0, 0.8, 0.0, 0.8))
        val export = compose(request(0.8, side(video, left, *playHoldPlay), other), composer)
        assertEquals(listOf(0 to false, 1 to false, 0 to true, 1 to false, 0 to true, 1 to true), asked)
        assertEquals(shownThen, export.numbers(0, 180))
        assertEquals((0 until 24).toList(), export.numbers(180, 360))

        val hopeless = PairComposer(context, decoderStallsAfterMs = 200) { _, _ -> decodersThat { Stalling(it, 0) } }
        assertThrows(DecoderStalled::class.java) { compose(request(0.8, other, other), hopeless) }
    }

    @Test
    fun aPartThatSkipsAheadDecodesOnlyFromTheFrameBeforeIt() {
        val video = numbered()
        val skipping = side(video, left, PairSegment(0.0, 0.1, 0.0, 0.1), PairSegment(0.1, 0.2, 1.7, 1.9))
        val export = compose(request(0.3, skipping, side(video, right, PairSegment(0.0, 0.3, 0.0, 0.3))))
        assertEquals((listOf(0, 1, 2) + (51..56)).map { it % 32 }, export.numbers(0, 180))
        assertEquals((0..8).toList(), export.numbers(180, 360))

        var fed = 0
        var drawn = 0
        val display = GlUtil.getDefaultEglDisplay()
        val gl = GlUtil.createEglContext(EGL14.EGL_NO_CONTEXT, display, 3, GlUtil.EGL_CONFIG_ATTRIBUTES_RGBA_8888)
        GlUtil.createFocusedPlaceholderEglSurface(gl, display)
        val callbacks = HandlerThread("frames").apply { start() }
        val source = PairSource(context, Uri.fromFile(video), 0)
        val reader = PairReader(
            source, GlUtil.createExternalTexture(), Handler(callbacks.looper), beat = {}
        ) { format, surface ->
            val real = phoneDecoders(context, false).createForVideoDecoding(format, surface, false, null)
            object : Codec by real {
                override fun getMaxPendingFrameCount() = real.maxPendingFrameCount
                override fun queueInputBuffer(buffer: DecoderInputBuffer) = real.queueInputBuffer(buffer).also { fed++ }
                override fun releaseOutputBuffer(render: Boolean) {
                    if (render) drawn++
                    real.releaseOutputBuffer(render)
                }
            }
        }
        val matrix = FloatArray(16)
        assertTrue(reader.advanceTo(1_000, matrix))
        val before = fed
        assertTrue(reader.advanceTo(1_901_000, matrix))
        assertFalse(reader.advanceTo(1_901_000, matrix))
        // A key frame every second. All of it is 60 frames, of which the last second is 30.
        assertTrue("fed ${fed - before} after the first $before", fed - before <= 31 && before < 30)
        assertTrue("drew $drawn", drawn in 2..6)
        reader.release()
        source.release()
        callbacks.quitSafely()
        GlUtil.destroyEglContext(display, gl)
    }

    /** The same samples in an MP4 of fragments, which doesn't say beforehand what is in it. */
    private fun fragmented(video: File) = File(folder, "fragmented.mp4").also { file ->
        val from = MediaExtractor().apply { setDataSource(video.path); selectTrack(0) }
        file.outputStream().use { output ->
            val muxer = FragmentedMp4Muxer.Builder(Channels.newChannel(output)).build()
            val track = muxer.addTrack(MediaFormatUtil.createFormatFromMediaFormat(from.getTrackFormat(0)))
            val buffer = ByteBuffer.allocateDirect(1 shl 20)
            while (true) {
                buffer.clear()
                val size = from.readSampleData(buffer, 0)
                if (size < 0) break
                val isKey = from.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0
                muxer.writeSampleData(
                    track, buffer, BufferInfo(from.sampleTime, size, if (isKey) C.BUFFER_FLAG_KEY_FRAME else 0)
                )
                from.advance()
            }
            muxer.close()
        }
        from.release()
    }

    @Test
    fun aVideoThatIsShorterThanAskedHoldsItsLastFrameAndABrokenOneIsRefused() {
        val video = numbered()
        val tooLong = PairSegment(0.0, 1.6, 1.8, 3.4)
        val export = compose(request(1.6, side(video, left, tooLong), side(fragmented(video), right, tooLong)))
        val wanted = (54..59).map { it % 32 } + List(42) { 59 % 32 }
        assertEquals(wanted, export.numbers(0, 180))
        assertEquals(wanted, export.numbers(180, 360))

        val bytes = video.readBytes()
        val index = String(bytes, Charsets.ISO_8859_1).indexOf("moov")
        assertTrue("the index has to come first for this", index in 0 until bytes.size / 2)
        val broken = File(folder, "broken.mp4").apply { writeBytes(bytes.copyOf(bytes.size / 2)) }
        val all = PairSegment(0.0, 2.0, 0.0, 2.0)
        val refused = assertThrows(VideoCutException::class.java) {
            compose(request(2.0, side(video, left, all), side(broken, right, all)))
        }
        assertEquals("ERR_SOURCE", refused.code)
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
