package com.boardsesh.videointake

import android.content.ContentResolver
import android.content.res.AssetFileDescriptor
import android.net.Uri
import android.os.CancellationSignal
import java.util.UUID

/** The scanner receives a short-lived capability, never authority to open an arbitrary file or content URI. */
object OpenVideos {
    internal data class Opening(val signal: CancellationSignal, val uri: Uri, val durationMs: Long)
    private val active = mutableMapOf<String, Opening>()

    @Synchronized
    internal fun remember(signal: CancellationSignal, uri: Uri, durationMs: Long): String {
        require(VideoPlace.of(uri) == VideoPlace.PHONE)
        return UUID.randomUUID().toString().also { active[it] = Opening(signal, uri, durationMs) }
    }

    @Synchronized
    internal fun forget(signal: CancellationSignal) {
        active.entries.removeAll { it.value.signal === signal }
    }

    @Synchronized
    internal fun opening(handle: String) = requireNotNull(active[handle])

    fun <T> read(resolver: ContentResolver, handle: String, use: (AssetFileDescriptor, Long) -> T): T {
        val (signal, uri, durationMs) = opening(handle)
        // A picker address may have switched to a cloud provider since it was first opened.
        VideoLibraryReader(resolver, signal).here(uri)
        return openPatiently { resolver.openAsFilmed(uri, signal) }.use { file ->
            signal.throwIfCanceled()
            use(file, durationMs).also { signal.throwIfCanceled() }
        }
    }
}
