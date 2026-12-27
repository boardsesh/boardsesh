@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.content.Context
import android.graphics.Bitmap
import android.opengl.EGL14
import android.opengl.EGLExt
import android.opengl.GLES20
import android.opengl.GLES30
import android.opengl.Matrix
import android.view.Surface
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.ColorInfo
import androidx.media3.common.util.GlProgram
import androidx.media3.common.util.GlUtil
import androidx.media3.common.util.UnstableApi

/**
 * An OpenGL context that draws on `surface`, an encoder's. Used and released on the thread that made it. With
 * `isTurned` the surface has the canvas on its left side.
 */
internal class PairCanvas(
    private val context: Context, surface: Surface, val width: Int, val height: Int, private val isTurned: Boolean
) {
    private val display = GlUtil.getDefaultEglDisplay()
    private val gl =
        GlUtil.createEglContext(EGL14.EGL_NO_CONTEXT, display, 3, GlUtil.EGL_CONFIG_ATTRIBUTES_RGBA_8888)
    private val target =
        GlUtil.createEglSurface(display, surface, C.COLOR_TRANSFER_SDR, /* isEncoderInputSurface= */ true)
    private val painter: GlProgram

    init {
        focus()
        painter = GlProgram(PLACE_CORNERS, PAINT)
        // Ordinary source-over on the values as they are, which are the ones a screen gets.
        GLES20.glBlendFuncSeparate(
            GLES20.GL_SRC_ALPHA, GLES20.GL_ONE_MINUS_SRC_ALPHA, GLES20.GL_ZERO, GLES20.GL_ONE
        )
    }

    private fun focus() =
        GlUtil.focusEglSurface(display, gl, target, if (isTurned) height else width, if (isTurned) width else height)

    fun clear() {
        focus()
        GLES20.glClearColor(0f, 0f, 0f, 1f)
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
    }

    /** `picture` counts from its top left, and its colours are not multiplied by their alpha. */
    fun draw(picture: Int, quad: PairQuad, clip: PairRect, opacity: Double, flipped: Boolean, isShrunk: Boolean) {
        painter.use()
        painter.setBufferAttribute("aPosition", quad.positions, 2)
        painter.setBufferAttribute("aLocal", quad.locals, 2)
        painter.setFloatsUniform("uCanvas", floatArrayOf(width.toFloat(), height.toFloat()))
        painter.setFloatsUniform("uHalf", floatArrayOf(quad.halfWidth.toFloat(), quad.halfHeight.toFloat()))
        painter.setFloatsUniform(
            "uClip",
            floatArrayOf(
                (clip.left * width).toFloat(), (clip.top * height).toFloat(),
                ((clip.left + clip.width) * width).toFloat(), ((clip.top + clip.height) * height).toFloat(),
            )
        )
        painter.setFloatUniform("uTurned", if (isTurned) 1f else 0f)
        painter.setFloatUniform("uFlip", if (flipped) -1f else 1f)
        painter.setFloatUniform("uOpacity", opacity.toFloat())
        painter.setSamplerTexIdUniform(
            "uPicture", picture, 0,
            if (isShrunk) C.TEXTURE_MIN_FILTER_LINEAR_MIPMAP_LINEAR else C.TEXTURE_MIN_FILTER_LINEAR
        )
        painter.bindAttributesAndUniforms()
        GLES20.glEnable(GLES20.GL_BLEND)
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
        GLES20.glDisable(GLES20.GL_BLEND)
        GlUtil.checkGlError()
    }

    /** Hands the canvas to the encoder. It can wait there until the encoder has room. */
    fun send(timeUs: Long) {
        EGLExt.eglPresentationTimeANDROID(display, target, timeUs * 1_000)
        check(EGL14.eglSwapBuffers(display, target)) { "The encoder took no frame" }
    }

    fun createLayerPicture(onto: Bitmap): Int = GlUtil.createTexture(onto)

    fun updateLayerPicture(texture: Int, onto: Bitmap) = GlUtil.setTexture(texture, onto)

    fun createKeeper(side: PairSide, source: PairSource) = PairKeeper(context, side, source, width)

    /** Takes all textures and programs with it. */
    fun release() {
        runCatching { GlUtil.destroyEglSurface(display, target) }
        runCatching { GlUtil.destroyEglContext(display, gl) }
    }

    private companion object {
        const val PLACE_CORNERS = """#version 300 es
in vec2 aPosition;
in vec2 aLocal;
uniform vec2 uCanvas;
uniform float uTurned;
out vec2 vPosition;
out vec2 vLocal;
void main() {
  vPosition = aPosition;
  vLocal = aLocal;
  vec2 place = vec2(aPosition.x / uCanvas.x * 2.0 - 1.0, 1.0 - aPosition.y / uCanvas.y * 2.0);
  gl_Position = vec4(mix(place, vec2(-place.y, place.x), uTurned), 0.0, 1.0);
}
"""

        // How much of a pixel lies inside an edge, so an edge between two pixels isn't moved to one of them.
        const val PAINT = """#version 300 es
precision highp float;
uniform sampler2D uPicture;
uniform vec2 uHalf;
uniform vec4 uClip;
uniform float uFlip;
uniform float uOpacity;
in vec2 vPosition;
in vec2 vLocal;
out vec4 outColor;
float inside(vec2 fromEdge) {
  vec2 share = clamp(fromEdge + 0.5, 0.0, 1.0);
  return share.x * share.y;
}
void main() {
  float inFrame = inside(uHalf - abs(vLocal));
  float inClip = inside(min(vPosition - uClip.xy, uClip.zw - vPosition));
  vec4 color = texture(uPicture, vec2(vLocal.x * uFlip, vLocal.y) / (2.0 * uHalf) + 0.5);
  outColor = vec4(color.rgb, color.a * uOpacity * min(inFrame, inClip));
}
"""
    }
}

/**
 * Keeps the frame of one side that shows now: upright, cropped, and in the colours it will have. Each frame is drawn
 * into it once. A hold draws the same pixels again, so it can't be brighter than what played before it.
 */
internal class PairKeeper(context: Context, side: PairSide, source: PairSource, canvasWidth: Int) {
    /** What the decoder draws on. */
    val arriving = GlUtil.createExternalTexture()
    val matrix = FloatArray(16)
    private val isSideways = source.format.rotationDegrees % 180 != 0
    private val size = source.format.run {
        if (isSideways) keptSize(side.crop, height, width) else keptSize(side.crop, width, height)
    }
    val isShrunk = shrinksALot(side, size.first, canvasWidth)
    val picture = GlUtil.createTexture(size.first, size.second, /* useHighPrecisionColorComponents= */ false)
    private val buffer = GlUtil.createFboForTexture(picture)
    private val stored = storedFromUpright(side.crop, source.format.rotationDegrees)
    private val program = if (source.isHdr) toneMapper(context, checkNotNull(source.format.colorInfo)) else copier()

    /** Draws what has arrived. */
    fun keep() {
        GlUtil.focusFramebufferUsingCurrentContext(buffer, size.first, size.second)
        val whole = FloatArray(16).also { Matrix.multiplyMM(it, 0, matrix, 0, stored, 0) }
        program.use()
        program.setSamplerTexIdUniform("uTexSampler", arriving, 0)
        program.setFloatsUniform("uTexTransformationMatrix", whole)
        program.setBufferAttribute(
            "aFramePosition", GlUtil.getNormalizedCoordinateBounds(), GlUtil.HOMOGENEOUS_COORDINATE_VECTOR_SIZE
        )
        program.bindAttributesAndUniforms()
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
        if (isShrunk) {
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, picture)
            GLES30.glGenerateMipmap(GLES20.GL_TEXTURE_2D)
        }
        GlUtil.checkGlError()
    }

    internal companion object {
        /** The phone's own way from a decoder's colours to RGB, as in a cut. */
        private const val COPY = """#extension GL_OES_EGL_image_external : require
precision highp float;
uniform samplerExternalOES uTexSampler;
varying vec2 vTexSamplingCoord;
void main() {
  gl_FragColor = vec4(texture2D(uTexSampler, vTexSamplingCoord).rgb, 1.0);
}
"""
        private const val COPY_CORNERS = """attribute vec4 aFramePosition;
uniform mat4 uTexTransformationMatrix;
varying vec2 vTexSamplingCoord;
void main() {
  gl_Position = aFramePosition;
  vTexSamplingCoord = (uTexTransformationMatrix * vec4(aFramePosition.xy * 0.5 + 0.5, 0.0, 1.0)).xy;
}
"""

        private fun copier() = GlProgram(COPY_CORNERS, COPY)

        // From media3's DefaultShaderProgram, which keeps them to itself.
        private val FROM_FULL_RANGE = floatArrayOf(1f, 1f, 1f, 0f, -0.1646f, 1.8814f, 1.4746f, -0.5714f, 0f)
        private val FROM_VIDEO_RANGE = floatArrayOf(1.1689f, 1.1689f, 1.1689f, 0f, -0.1881f, 2.1502f, 1.6853f, -0.653f, 0f)

        /** media3's own shader, which tone-maps a cut too, except for its answer where a colour has no green. */
        const val HDR_TO_SDR = "shaders/boardsesh_pair_hdr_to_sdr_es3.glsl"

        private fun toneMapper(context: Context, colors: ColorInfo): GlProgram {
            if (!GlUtil.isYuvTargetExtensionSupported()) {
                throw VideoCutException("ERR_UNSUPPORTED", "The phone can't draw an HDR video in the colours of a normal one")
            }
            return GlProgram(
                context, "shaders/vertex_shader_transformation_es3.glsl",
                HDR_TO_SDR
            ).also { setToneMapping(it, colors.colorRange == C.COLOR_RANGE_FULL, colors.colorTransfer) }
        }

        fun setToneMapping(program: GlProgram, isFullRange: Boolean, transfer: Int) {
            program.setFloatsUniform("uYuvToRgbColorTransform", if (isFullRange) FROM_FULL_RANGE else FROM_VIDEO_RANGE)
            program.setFloatsUniform("uRgbMatrix", GlUtil.create4x4IdentityMatrix())
            program.setFloatsUniform("uTransformationMatrix", GlUtil.create4x4IdentityMatrix())
            program.setIntUniform("uInputColorTransfer", transfer)
            program.setIntUniform("uApplyHdrToSdrToneMapping", GLES20.GL_TRUE)
            program.setIntUniform("uOutputColorTransfer", C.COLOR_TRANSFER_GAMMA_2_2)
        }
    }
}
