@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.graphics.SurfaceTexture
import android.os.Handler
import android.os.HandlerThread
import android.view.Surface
import androidx.annotation.OptIn
import androidx.media3.common.Format
import androidx.media3.common.util.UnstableApi
import androidx.media3.decoder.DecoderInputBuffer
import androidx.media3.transformer.Codec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.lang.reflect.Proxy
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
class StoppableDecodersTest {
    private val buffer = DecoderInputBuffer(DecoderInputBuffer.BUFFER_REPLACEMENT_MODE_DISABLED)

    private inline fun <reified Type> fake(crossinline answer: (String) -> Any?): Type =
        Proxy.newProxyInstance(Type::class.java.classLoader, arrayOf(Type::class.java)) { _, method, _ ->
            answer(method.name)
        } as Type

    /** Decoders that always have room for a frame. */
    private fun decoders() = StoppableDecoders(
        fake { fake<Codec> { call -> if (call == "getMaxPendingFrameCount") 3 else true } }
    )

    private fun StoppableDecoders.create() =
        createForVideoDecoding(Format.Builder().build(), Surface(SurfaceTexture(0)), false, null)

    @Test
    fun `waits for the frame being written and then takes no more`() {
        val player = HandlerThread("player").apply { start() }
        val decoders = decoders()
        lateinit var decoder: Codec
        val writing = CountDownLatch(1)
        var written = false
        Handler(player.looper).post {
            decoder = decoders.create()
            assertTrue(decoder.maybeDequeueInputBuffer(buffer))
            writing.countDown()
            Thread.sleep(200)
            written = true
        }
        assertTrue(writing.await(5, TimeUnit.SECONDS))

        decoders.stop()
        assertTrue("the player was still writing", written)
        assertFalse(decoder.maybeDequeueInputBuffer(buffer))
        assertEquals("the wrapped decoder's own limit", 3, decoder.maxPendingFrameCount)
        player.quit()
    }

    @Test
    fun `a decoder made after the stop takes nothing`() {
        val decoders = decoders()
        decoders.stop()
        assertFalse(decoders.create().maybeDequeueInputBuffer(buffer))
    }

    @Test
    fun `leaves the run-in on the sound only when told to`() {
        val asked = mutableListOf<Format>()
        val decoders = Proxy.newProxyInstance(
            Codec.DecoderFactory::class.java.classLoader, arrayOf(Codec.DecoderFactory::class.java)
        ) { _, _, given ->
            asked += given[0] as Format
            fake<Codec> { true }
        } as Codec.DecoderFactory
        val iphone = Format.Builder().setSampleRate(48_000).setEncoderDelay(2_112).setEncoderPadding(300).build()
        for (keepRunIn in listOf(false, true)) {
            StoppableDecoders(decoders, keepRunIn).createForAudioDecoding(iphone, null)
        }
        assertEquals(listOf(2_112 to 300, 0 to 0), asked.map { it.encoderDelay to it.encoderPadding })
        assertEquals(48_000, asked.last().sampleRate)
    }

    @Test
    fun `does not wait for a player that is gone`() {
        val player = HandlerThread("player").apply { start() }
        val decoders = decoders()
        Handler(player.looper).post { decoders.create() }
        player.quitSafely()
        player.join()
        val started = System.nanoTime()
        decoders.stop()
        assertTrue(System.nanoTime() - started < 500_000_000)
    }
}
