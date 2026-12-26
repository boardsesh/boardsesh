package com.boardsesh.videointake

/** What JS has opened, by the name it gave. A release can come before its opening has begun. */
internal class LibraryOpenings {
    private companion object {
        /** A release that no opening follows is an old one, for something that never opened. */
        const val EARLY_ONES = 64
    }

    private val open = HashSet<String>()
    private val early = LinkedHashSet<String>()

    /** False when it was released already. */
    @Synchronized
    fun begin(handle: String): Boolean {
        if (early.remove(handle)) return false
        open += handle
        return true
    }

    /** Whether somebody still wants it. */
    @Synchronized
    fun isWanted(handle: String): Boolean = handle in open

    @Synchronized
    fun release(handle: String) {
        if (open.remove(handle)) return
        early += handle
        while (early.size > EARLY_ONES) early.remove(early.first())
    }
}
