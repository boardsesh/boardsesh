@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import androidx.annotation.OptIn
import androidx.media3.common.Format
import androidx.media3.common.Metadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.muxer.BufferInfo
import androidx.media3.muxer.Muxer
import java.nio.ByteBuffer
import kotlin.math.max

/**
 * Writes what Transformer read around a cut as the cut itself: times start at 0, the frame
 * already on screen at the start comes first, and nothing past the end is kept.
 */
internal class CutMuxer(private val muxer: Muxer, private val cut: CutTiming) : Muxer {
    private var pictureTrack: Int? = null

    override fun addTrack(format: Format): Int {
        val track = muxer.addTrack(format)
        if (MimeTypes.isVideo(format.sampleMimeType)) pictureTrack = track
        return track
    }

    override fun writeSampleData(trackId: Int, byteBuffer: ByteBuffer, bufferInfo: BufferInfo) {
        val timeUs = if (trackId == pictureTrack) {
            max(0, bufferInfo.presentationTimeUs - cut.pictureLeadUs)
        } else {
            bufferInfo.presentationTimeUs - cut.soundLeadUs
        }
        // With no lead, sound below 0 is the encoder's own run-in, which the muxer marks to be skipped.
        if (timeUs >= cut.lengthUs || (timeUs < 0 && cut.soundLeadUs > 0)) return
        muxer.writeSampleData(trackId, byteBuffer, BufferInfo(timeUs, bufferInfo.size, bufferInfo.flags))
    }

    override fun addMetadataEntry(metadataEntry: Metadata.Entry) = muxer.addMetadataEntry(metadataEntry)

    override fun close() = muxer.close()

    class Factory(private val muxers: Muxer.Factory, private val cut: CutTiming) : Muxer.Factory by muxers {
        override fun create(path: String): Muxer = CutMuxer(muxers.create(path), cut)

        // Kotlin's delegation skips default methods of a Java interface.
        override fun supportsWritingNegativeTimestampsInEditList() =
            muxers.supportsWritingNegativeTimestampsInEditList()
    }
}
