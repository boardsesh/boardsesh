package com.boardsesh.videointake

/** Lets one update through every quarter of a second. The copy goes on, so a dropped one is soon replaced. */
internal class ProgressThrottle {
    companion object {
        const val INTERVAL_MS = 250L

        fun fraction(copied: Long, total: Long?): Double? =
            if (total == null || total <= 0) null else (copied.toDouble() / total).coerceIn(0.0, 1.0)
    }

    private var sentAt: Long? = null

    fun isDue(nowMs: Long): Boolean {
        sentAt?.let { if (nowMs - it < INTERVAL_MS) return false }
        sentAt = nowMs
        return true
    }
}
