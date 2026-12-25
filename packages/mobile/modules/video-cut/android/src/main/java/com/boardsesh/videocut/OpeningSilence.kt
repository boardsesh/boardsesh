@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import androidx.annotation.OptIn
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.audio.AudioProcessor.StreamMetadata
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.Buffer
import java.nio.ByteBuffer
import kotlin.math.min

/**
 * Silence while the opening is up, and then the sound of the cut, without what was read from before it.
 *
 * It belongs on the whole composition and not on the clip: only there does the sound start when the
 * picture does, also when the clip's own sound track starts late.
 */
internal class OpeningSilence(private val opening: OpeningTiming) : BaseAudioProcessor() {
    private var silentBytes = 0L
    private var skippedBytes = 0L

    override fun onConfigure(inputAudioFormat: AudioFormat): AudioFormat = inputAudioFormat

    override fun onFlush(streamMetadata: StreamMetadata) {
        silentBytes = bytesIn(opening.lengthUs)
        skippedBytes = bytesIn(opening.soundSkipUs)
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        // media3 comes back with the same input as long as some of it is left.
        if (silentBytes > 0) {
            val size = min(silentBytes, SILENT_FRAMES * inputAudioFormat.bytesPerFrame).toInt()
            send(replaceOutputBuffer(size).put(ByteArray(size)))
            silentBytes -= size
            return
        }
        val skipped = min(skippedBytes, inputBuffer.remaining().toLong()).toInt()
        (inputBuffer as Buffer).position(inputBuffer.position() + skipped)
        skippedBytes -= skipped
        if (inputBuffer.hasRemaining()) send(replaceOutputBuffer(inputBuffer.remaining()).put(inputBuffer))
    }

    // As a Buffer, because ByteBuffer has its own flip() and position() only on newer versions of Android.
    private fun send(filled: Buffer) {
        filled.flip()
    }

    private fun bytesIn(timeUs: Long): Long {
        if (inputAudioFormat == AudioFormat.NOT_SET) return 0
        return timeUs * inputAudioFormat.sampleRate / 1_000_000 * inputAudioFormat.bytesPerFrame
    }

    private companion object {
        const val SILENT_FRAMES = 4_096L
    }
}
