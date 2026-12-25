@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Effect
import androidx.media3.common.GlObjectsProvider
import androidx.media3.common.GlTextureInfo
import androidx.media3.common.VideoFrameProcessingException
import androidx.media3.common.util.GlUtil
import androidx.media3.common.util.Size
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.GlEffect
import androidx.media3.effect.GlShaderProgram
import androidx.media3.effect.MatrixTransformation
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.PassthroughShaderProgram
import kotlin.math.max

/** All that happens to the picture, in order. Fails when `edit` has layers and there is no overlay to draw them. */
internal fun videoEffects(
    edit: VideoEdit, clip: VideoClip, overlay: LayerOverlay? = null, repeats: List<RepeatedFrame> = emptyList(),
    opening: OpeningTiming? = null
): List<Effect> {
    val fit = edit.frame?.let { FrameFit(it, clip) } ?: FitCutSize
    if (edit.drawn().isEmpty()) return listOf(fit)
    val repeat = if (repeats.isEmpty() && opening == null) null else RepeatFrames(repeats, opening)
    return listOfNotNull(fit, repeat, OverlayEffect(listOf(checkNotNull(overlay) { "Nothing draws the layers" })))
}

/** Puts the upright clip in its place in the frame. What stays empty is black. */
internal class FrameFit(private val frame: VideoFrame, private val clip: VideoClip) : MatrixTransformation {
    private val matrix = Matrix()

    override fun configure(inputWidth: Int, inputHeight: Int): Size {
        val place = frame.placementOf(inputWidth, inputHeight)
        // OpenGL counts from -1 to 1, from the bottom left. The clip starts out filling all of that.
        matrix.setScale((place.width / frame.width).toFloat(), (place.height / frame.height).toFloat())
        matrix.postTranslate(
            ((2 * place.left + place.width) / frame.width - 1).toFloat(),
            (1 - (2 * place.top + place.height) / frame.height).toFloat(),
        )
        return Size(frame.width, frame.height)
    }

    override fun getMatrix(presentationTimeUs: Long) = matrix

    /** A 4K landscape clip fitted into a portrait frame shrinks to a quarter. One sample would skip pixels. */
    override fun getGlTextureMinFilter(): Int {
        val isMuchSmaller = frame.placementOf(clip.width, clip.height).width * 2 < clip.width
        // Before OpenGL ES 3 this needs a clip whose edges are powers of two.
        val canShrink = runCatching { GlUtil.getContextMajorVersion() >= 3 }.getOrDefault(false)
        return if (isMuchSmaller && canShrink) C.TEXTURE_MIN_FILTER_LINEAR_MIPMAP_LINEAR else C.TEXTURE_MIN_FILTER_LINEAR
    }
}

/**
 * Sends some frames on a second time, for the layers to change on. Before an opening it also sends the
 * first one on until the opening is over, and all others that much later. It draws nothing itself.
 */
internal class RepeatFrames(
    private val repeats: List<RepeatedFrame>, private val opening: OpeningTiming? = null
) : GlEffect {
    override fun toGlShaderProgram(context: Context, useHdr: Boolean): GlShaderProgram = object : PassthroughShaderProgram() {
        private var output: GlShaderProgram.OutputListener? = null

        /** How often the frame still has to come back before the clip's next one may take its place. */
        private var inUse = 0
        private var isFirst = true

        override fun setOutputListener(outputListener: GlShaderProgram.OutputListener) {
            super.setOutputListener(outputListener)
            output = outputListener
        }

        override fun queueInputFrame(provider: GlObjectsProvider, texture: GlTextureInfo, presentationTimeUs: Long) {
            val times = frameTimes(presentationTimeUs, isFirst, repeats, opening)
            isFirst = false
            inUse = times.size - 1
            super.queueInputFrame(provider, texture, times.first())
            times.drop(1).forEach { output?.onOutputFrameAvailable(texture, it) }
        }

        override fun releaseOutputFrame(outputTexture: GlTextureInfo) {
            if (inUse > 0) inUse-- else super.releaseOutputFrame(outputTexture)
        }

        override fun flush() {
            inUse = 0
            isFirst = true
            super.flush()
        }
    }
}

/**
 * The layers as one picture over the whole frame, pixel on pixel. media3 calls this on its own
 * thread with times that count from where Transformer starts to read, `leadUs` before the cut. With an
 * opening they are those of the finished file, and there is no lead.
 */
internal class LayerOverlay(private val painter: LayerPainter, private val leadUs: Long) : BitmapOverlay() {
    private var picture: Bitmap? = null
    private var painted: List<Int> = emptyList()

    override fun configure(videoSize: Size) {
        super.configure(videoSize)
        painter.setFrame(videoSize.width, videoSize.height)
        picture = Bitmap.createBitmap(videoSize.width, videoSize.height, Bitmap.Config.ARGB_8888)
        painted = emptyList()
    }

    /** media3 uploads the picture again only after it has changed. */
    override fun getBitmap(presentationTimeUs: Long): Bitmap {
        val onto = checkNotNull(picture)
        val shown = painter.shownAt(max(0, presentationTimeUs - leadUs))
        if (shown != painted) {
            try {
                painter.paint(shown, onto)
            } catch (failure: Exception) {
                throw VideoFrameProcessingException(failure, presentationTimeUs)
            } catch (full: OutOfMemoryError) {
                throw VideoFrameProcessingException(IllegalStateException("Not enough memory for the layers", full))
            }
            painted = shown
        }
        return onto
    }

    override fun release() {
        super.release()
        picture?.recycle()
        picture = null
    }
}
