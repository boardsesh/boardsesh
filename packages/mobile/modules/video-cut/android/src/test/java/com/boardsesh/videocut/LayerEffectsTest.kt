@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import androidx.annotation.OptIn
import androidx.media3.common.Effect
import androidx.media3.common.GlObjectsProvider
import androidx.media3.common.GlTextureInfo
import androidx.media3.common.util.Size
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.DefaultGlObjectsProvider
import androidx.media3.effect.GlShaderProgram
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.math.abs

/** With Android's own drawing code, which Robolectric runs on the computer. Only OpenGL is missing. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [30])
class LayerEffectsTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val folders = listOf(context.cacheDir)

    /** Four equal columns: grey, violet, half see-through white, half see-through violet. */
    private fun sticker(side: Int = 200): String {
        val picture = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
        for (x in 0 until side) for (y in 0 until side) picture.setPixel(x, y, COLUMNS[x * 4 / side])
        return file(picture)
    }

    private fun file(picture: Bitmap): String = File.createTempFile("a sticker #", ".png", context.cacheDir)
        .also { file -> file.outputStream().use { picture.compress(Bitmap.CompressFormat.PNG, 100, it) } }.toURI().toString()

    private fun layer(
        imageUri: String, x: Double = 0.5, y: Double = 0.5, width: Double = 0.4, turn: Double = 0.0,
        start: Double = 0.0, end: Double? = null,
    ) = VideoLayer(imageUri, x, y, width, turn, start, end)

    private fun paint(vararg layers: VideoLayer): Bitmap {
        val picture = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
        LayerPainter(layers.toList(), WIDTH, HEIGHT, folders).paint(layers.indices.toList(), picture)
        return picture
    }

    private fun assertColour(want: Int, picture: Bitmap, x: Double, y: Double) {
        val got = picture.getPixel((x * picture.width).toInt(), (y * picture.height).toInt())
        val isNear = listOf(24, 16, 8, 0).all { abs((got ushr it and 0xFF) - (want ushr it and 0xFF)) <= 2 }
        assertTrue("$x, $y is ${Integer.toHexString(got)}, not ${Integer.toHexString(want)}", isNear)
    }

    @Test
    fun `keeps the colours of the PNG and does not multiply them by their alpha`() {
        val picture = paint(layer(sticker()))
        assertEquals("media3 multiplies them itself", false, picture.isPremultiplied)
        for ((column, x) in listOf(0.35, 0.45, 0.55, 0.65).withIndex()) assertColour(COLUMNS[column], picture, x, 0.5)
        assertColour(Color.TRANSPARENT, picture, 0.1, 0.5)
        // What a premultiplied picture would hold for the half see-through white.
        assertNotEquals(0x80808080.toInt(), picture.getPixel((0.55 * WIDTH).toInt(), HEIGHT / 2))
    }

    @Test
    fun `draws in order, turns clockwise and lets a layer hang out of the frame`() {
        val picture = paint(
            layer(sticker(), width = 0.8), layer(sticker(), turn = 90.0), layer(sticker(), x = 0.0, y = 0.0, width = 0.8),
            layer(sticker(), x = -3.0, y = 9.0),
        )
        assertColour(COLUMNS[0], picture, 0.45, 0.39)
        assertColour(Color.rgb(151, 132, 255), picture, 0.45, 0.61)
        assertColour(COLUMNS[0], picture, 0.15, 0.5)
        assertColour(COLUMNS[2], picture, 0.05, 0.05)
        assertColour(Color.TRANSPARENT, picture, 0.95, 0.95)
    }

    @Test
    fun `shows an opening whole, on black, with nothing of the video around it`() {
        // Square, in a frame of 240 x 320.
        val opening = VideoOpening(sticker(), 2.0).toLayer()
        val picture = paint(layer(sticker(), y = 0.05), opening)
        assertColour(COLUMNS[0], picture, 0.125, 0.5)
        assertColour(Color.rgb(151, 132, 255), picture, 0.375, 0.14)
        assertColour(Color.rgb(128, 128, 128), picture, 0.625, 0.5)
        for (y in listOf(0.02, 0.11, 0.89, 0.98)) assertColour(Color.BLACK, picture, 0.5, y)
        // As wide as the frame when that is what it runs out of, and as high in a wide one.
        val wide = Bitmap.createBitmap(HEIGHT, WIDTH, Bitmap.Config.ARGB_8888)
        LayerPainter(listOf(opening), HEIGHT, WIDTH, folders).paint(listOf(0), wide)
        assertColour(COLUMNS[0], wide, 0.2, 0.02)
        assertColour(Color.BLACK, wide, 0.1, 0.5)
    }

    @Test
    fun `decodes a picture no larger than it is drawn, without skipping pixels`() {
        // Every other column black. Skipping would leave it all black or all white.
        val stripes = Bitmap.createBitmap(1024, 64, Bitmap.Config.ARGB_8888)
        for (x in 0 until 1024) for (y in 0 until 64) stripes.setPixel(x, y, if (x % 2 == 0) Color.BLACK else Color.WHITE)
        val painter = LayerPainter(listOf(layer(file(stripes), width = 1.0)), WIDTH, HEIGHT, folders)
        assertEquals(WIDTH to 15, painter.picture(0).let { it.width to it.height })
        val level = Color.red(painter.picture(0).getPixel(100, 7))
        assertTrue("stripes became $level", level in 118..138)

        val small = LayerPainter(listOf(layer(sticker(side = 40), width = 9.0)), WIDTH, HEIGHT, folders)
        assertEquals(40, small.picture(0).width)
    }

    @Test
    fun `decodes a picture once for all layers that draw it equally wide`() {
        val image = sticker()
        val layers = listOf(layer(image, width = 0.5), layer(image, width = 0.5), layer(image, width = 0.25))
        val painter = LayerPainter(layers, WIDTH, HEIGHT, folders)
        assertSame(painter.picture(0), painter.picture(1))
        assertNotSame(painter.picture(0), painter.picture(2))
    }

    @Test
    fun `refuses a picture that is missing, broken or outside the app`() {
        val whole = File(java.net.URI(sticker()))
        val short = File(context.cacheDir, "short.png").apply { writeBytes(whole.readBytes().let { it.copyOf(it.size - 30) }) }
        val outside = File.createTempFile("outside", ".png").apply { writeBytes(whole.readBytes()) }
        for (file in listOf(short, outside, File(context.cacheDir, "missing.png"))) {
            val refused = assertThrows(file.name, VideoCutException::class.java) {
                LayerPainter(listOf(layer(file.toURI().toString())), WIDTH, HEIGHT, folders)
            }
            assertEquals("ERR_LAYER", refused.code)
        }
        // One that disappears during the cut comes back inside media3's own error.
        assertEquals("ERR_LAYER", cutError(RuntimeException("Video frame processing error", layerError(0))).code)
    }

    @Test
    fun `counts layer times from the start of the cut and paints only when a layer comes or goes`() {
        val painter = LayerPainter(listOf(layer(sticker(), start = 0.5, end = 1.0)), WIDTH, HEIGHT, folders)
        // Transformer starts to read 20 ms before the cut.
        val overlay = LayerOverlay(painter, leadUs = 20_000).apply { configure(Size(WIDTH, HEIGHT)) }
        fun isShown(timeUs: Long) = Color.alpha(overlay.getBitmap(timeUs).getPixel((0.35 * WIDTH).toInt(), HEIGHT / 2)) > 0
        assertEquals(false, isShown(0))
        assertEquals(false, isShown(500_000))
        assertEquals(true, isShown(520_000))
        val painted = overlay.getBitmap(520_000).generationId
        assertEquals("media3 would upload it again", painted, overlay.getBitmap(1_019_000).generationId)
        assertEquals(false, isShown(1_020_000))

        painter.close()
        assertThrows(Exception::class.java) { overlay.getBitmap(520_000) }
    }

    @Test
    fun `gives the export the layers, last and after the stills`() {
        val clip = VideoClip(1, 0, 1, 1920, 1080, hasSound = false)
        val frame = VideoFrame(1080, 1920, fills = true, focusX = 0.5, focusY = 0.5)
        val layers = listOf(layer(sticker()))
        val overlay = LayerOverlay(LayerPainter(layers, WIDTH, HEIGHT, folders), leadUs = 0)
        fun kinds(effects: List<Effect>) = effects.map { it.javaClass.simpleName }

        assertEquals(listOf("FitCutSize"), kinds(videoEffects(VideoEdit(), clip)))
        assertEquals(listOf("FrameFit"), kinds(videoEffects(VideoEdit(frame), clip)))
        assertEquals(listOf("FitCutSize", "OverlayEffect"), kinds(videoEffects(VideoEdit(null, layers), clip, overlay)))
        assertEquals(
            listOf("FrameFit", "RepeatFrames", "OverlayEffect"),
            kinds(videoEffects(VideoEdit(frame, layers), clip, overlay, listOf(RepeatedFrame(100_000, 400_000)))),
        )
        assertThrows(IllegalStateException::class.java) { videoEffects(VideoEdit(frame, layers), clip) }
        // An opening is drawn even when there is nothing else.
        val opened = VideoEdit(frame, opening = VideoOpening(sticker(), 2.0))
        val timing = OpeningTiming(2_000_000, 0, 0)
        assertEquals(
            listOf("FrameFit", "RepeatFrames", "OverlayEffect"),
            kinds(videoEffects(opened, clip, overlay, opening = timing)),
        )
        assertThrows(IllegalStateException::class.java) { videoEffects(opened, clip, opening = timing) }
    }

    @Test
    fun `puts the clip in its place in OpenGL's coordinates`() {
        fun corners(frame: VideoFrame, clipWidth: Int, clipHeight: Int): FloatArray {
            val clip = VideoClip(1, 0, 1, clipWidth, clipHeight, hasSound = false)
            val fit = FrameFit(frame, clip)
            assertEquals(Size(frame.width, frame.height), fit.configure(clipWidth, clipHeight))
            // The bottom left and the top right corner.
            return floatArrayOf(-1f, -1f, 1f, 1f).also(fit.getMatrix(0)::mapPoints)
        }
        val whole = VideoFrame(1080, 1920, fills = false, focusX = 0.5, focusY = 0.5)
        assertArrayEquals(floatArrayOf(-1f, -0.3164f, 1f, 0.3164f), corners(whole, 1920, 1080), 0.001f)
        val top = VideoFrame(1080, 1920, fills = true, focusX = 0.5, focusY = 0.0)
        assertArrayEquals("the top stays in view", floatArrayOf(-1f, -3f, 1f, 1f), corners(top, 540, 1920), 0.001f)
        val left = VideoFrame(1080, 1920, fills = true, focusX = 0.0, focusY = 0.5)
        assertArrayEquals("the left stays in view", floatArrayOf(-1f, -1f, 6.111f, 1f), corners(left, 1920, 960), 0.001f)
    }

    @Test
    fun `sends a still on again before it asks for the next frame`() {
        val sent = mutableListOf<Long>()
        val returned = mutableListOf<GlTextureInfo>()
        val program = RepeatFrames(listOf(RepeatedFrame(100_000, 400_000), RepeatedFrame(100_000, 700_000)))
            .toGlShaderProgram(context, false)
        program.setOutputListener(object : GlShaderProgram.OutputListener {
            override fun onOutputFrameAvailable(outputTexture: GlTextureInfo, presentationTimeUs: Long) {
                sent += presentationTimeUs
            }
        })
        program.setInputListener(object : GlShaderProgram.InputListener {
            override fun onInputFrameProcessed(inputTexture: GlTextureInfo) {
                returned += inputTexture
            }
        })
        val provider: GlObjectsProvider = DefaultGlObjectsProvider()
        val texture = GlTextureInfo(7, -1, -1, WIDTH, HEIGHT)
        program.queueInputFrame(provider, texture, 66_667)
        program.releaseOutputFrame(texture)
        assertEquals(1, returned.size)
        program.queueInputFrame(provider, texture, 100_001)
        assertEquals(listOf(66_667L, 100_001L, 400_000L, 700_000L), sent)
        repeat(2) { program.releaseOutputFrame(texture) }
        assertEquals("still in use", 1, returned.size)
        program.releaseOutputFrame(texture)
        assertEquals(2, returned.size)
    }

    @Test
    fun `holds the first frame until the opening is over`() {
        val sent = mutableListOf<Long>()
        var returned = 0
        val program = RepeatFrames(emptyList(), OpeningTiming(100_000, pictureLeadUs = 20_000, soundSkipUs = 0))
            .toGlShaderProgram(context, false)
        program.setOutputListener(object : GlShaderProgram.OutputListener {
            override fun onOutputFrameAvailable(outputTexture: GlTextureInfo, presentationTimeUs: Long) {
                sent += presentationTimeUs
            }
        })
        program.setInputListener(object : GlShaderProgram.InputListener {
            override fun onInputFrameProcessed(inputTexture: GlTextureInfo) {
                returned += 1
            }
        })
        val provider: GlObjectsProvider = DefaultGlObjectsProvider()
        val texture = GlTextureInfo(7, -1, -1, WIDTH, HEIGHT)
        program.queueInputFrame(provider, texture, 0)
        assertEquals(listOf(0L, 33_333, 66_666, 100_000), sent)
        repeat(3) { program.releaseOutputFrame(texture) }
        assertEquals("still in use", 0, returned)
        program.releaseOutputFrame(texture)
        assertEquals(1, returned)
        program.queueInputFrame(provider, texture, 33_333)
        assertEquals(113_333L, sent.last())
        assertEquals(5, sent.size)
    }

    private companion object {
        const val WIDTH = 240
        const val HEIGHT = 320
        val COLUMNS = listOf(Color.rgb(128, 128, 128), Color.rgb(151, 132, 255), 0x80FFFFFF.toInt(), Color.argb(128, 151, 132, 255))
    }
}
