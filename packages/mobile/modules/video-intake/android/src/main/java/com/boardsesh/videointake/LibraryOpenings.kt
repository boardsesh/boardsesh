package com.boardsesh.videointake

import android.os.CancellationSignal

/** What JS has opened, by the name it gave. A release can come before its opening has begun, or while it goes on. */
internal class LibraryOpenings {
    private companion object {
        /** A release that no opening follows is an old one, for something that never opened. */
        const val EARLY_ONES = 64
    }

    private val open = HashMap<String, CancellationSignal>()
    private val early = LinkedHashSet<String>()

    /** What a release cancels. null when it was released already. */
    @Synchronized
    fun begin(handle: String): CancellationSignal? {
        if (early.remove(handle)) return null
        return CancellationSignal().also { open[handle] = it }
    }

    /** Whether somebody still wants it. */
    @Synchronized
    fun isWanted(handle: String): Boolean = handle in open

    fun release(handle: String) {
        // Not while others wait: it calls the app that has the video.
        take(handle)?.cancel()
    }

    @Synchronized
    private fun take(handle: String): CancellationSignal? {
        open.remove(handle)?.let { return it }
        early += handle
        while (early.size > EARLY_ONES) early.remove(early.first())
        return null
    }
}
