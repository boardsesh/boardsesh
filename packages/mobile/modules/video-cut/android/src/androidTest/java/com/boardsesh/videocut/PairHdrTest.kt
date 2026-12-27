@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.content.Context
import android.opengl.EGL14
import android.opengl.GLES20
import android.opengl.GLES30
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.GlProgram
import androidx.media3.common.util.GlUtil
import androidx.media3.common.util.UnstableApi
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * The shader for HDR on made-up colours. An emulator can't read a decoder's own colours, so the one sampler that does
 * is replaced by an ordinary one. What a real HDR video looks like, only a phone can show.
 */
class PairHdrTest {
    /** 10-bit video range Y, Cb and Cr in, RGB from 0 to 255 out. */
    private fun shown(vararg yuv: Int): List<Int> {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val display = GlUtil.getDefaultEglDisplay()
        val gl = GlUtil.createEglContext(EGL14.EGL_NO_CONTEXT, display, 3, GlUtil.EGL_CONFIG_ATTRIBUTES_RGBA_8888)
        GlUtil.createFocusedPlaceholderEglSurface(gl, display)
        fun asset(name: String) = context.assets.open(name).reader().use { it.readText() }
        val fragment = asset(PairKeeper.HDR_TO_SDR).lines().filterNot { it.startsWith("#extension") }
            .joinToString("\n").replace("uniform __samplerExternal2DY2YEXT", "uniform highp sampler2D")
        val program = GlProgram(asset("shaders/vertex_shader_transformation_es3.glsl"), fragment)
        PairKeeper.setToneMapping(program, isFullRange = false, transfer = C.COLOR_TRANSFER_ST2084)

        val picture = GlUtil.createTexture(1, 1, /* useHighPrecisionColorComponents= */ true)
        val given = ByteBuffer.allocateDirect(16).order(ByteOrder.nativeOrder())
        yuv.forEach { given.putFloat(it / 1023f) }
        given.putFloat(1f).rewind()
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, picture)
        GLES30.glTexImage2D(
            GLES20.GL_TEXTURE_2D, 0, GLES30.GL_RGBA16F, 1, 1, 0, GLES20.GL_RGBA, GLES20.GL_FLOAT, given
        )
        val output = GlUtil.createFboForTexture(GlUtil.createTexture(1, 1, false))
        GlUtil.focusFramebufferUsingCurrentContext(output, 1, 1)
        program.use()
        program.setSamplerTexIdUniform("uTexSampler", picture, 0)
        program.setFloatsUniform("uTexTransformationMatrix", GlUtil.create4x4IdentityMatrix())
        program.setBufferAttribute(
            "aFramePosition", GlUtil.getNormalizedCoordinateBounds(), GlUtil.HOMOGENEOUS_COORDINATE_VECTOR_SIZE
        )
        program.bindAttributesAndUniforms()
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
        val got = ByteBuffer.allocateDirect(4)
        GLES20.glReadPixels(0, 0, 1, 1, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, got)
        GlUtil.checkGlError()
        GlUtil.destroyEglContext(display, gl)
        return List(3) { got.get(it).toInt() and 255 }
    }

    @Test
    fun aColourWithoutGreenIsNeitherWhiteNorBlack() {
        assertEquals(listOf(0, 0, 0), shown(64, 512, 512))
        val (red, greenOfRed, blueOfRed) = shown(207, 434, 741)
        assertTrue("red became $red, $greenOfRed, $blueOfRed", red in 100..254 && greenOfRed == 0 && blueOfRed < 20)
        val (redOfBlue, greenOfBlue, blue) = shown(95, 741, 491)
        assertTrue("blue became $redOfBlue, $greenOfBlue, $blue", blue in 100..254 && redOfBlue < 40)
        assertTrue("$greenOfBlue", greenOfBlue < 40)
    }

    @Test
    fun greysKeepTheirOrder() {
        val greys = listOf(64, 200, 400, 573, 700).map { shown(it, 512, 512)[1] }
        assertEquals(greys.sorted().distinct(), greys)
    }
}
