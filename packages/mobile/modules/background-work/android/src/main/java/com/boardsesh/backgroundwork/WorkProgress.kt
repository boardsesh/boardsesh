package com.boardsesh.backgroundwork

/**
 * How far the work is, for the notification. It never goes back, whatever the app says: a bar that slips looks
 * broken.
 */
internal class WorkProgress {
    var completed = 0
        private set

    /** The units for `fraction` when that is a step forward, else null. */
    fun advance(fraction: Double): Int? {
        if (!fraction.isFinite()) return null
        val units = (fraction.coerceIn(0.0, 1.0) * TOTAL).toInt()
        if (units <= completed) return null
        completed = units
        return units
    }

    companion object {
        const val TOTAL = 1000
    }
}
