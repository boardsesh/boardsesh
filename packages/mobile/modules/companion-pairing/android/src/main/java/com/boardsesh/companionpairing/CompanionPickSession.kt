package com.boardsesh.companionpairing

/** What one pick ends with. [code] is the `status` JS reads. */
sealed class PickOutcome(val code: String) {
    data class Picked(val deviceId: String, val name: String?, val rssi: Int?) : PickOutcome("picked")
    object Cancelled : PickOutcome("cancelled")
    object NoneFound : PickOutcome("none_found")
    object Failed : PickOutcome("failed")
}

/**
 * One pick at a time, settled exactly once.
 *
 * Android answers through three doors (the companion callback, the activity
 * result and, on Android 12, silence), and two of them often speak for the same
 * pick. Before the chooser is on screen the callback and our own timer may end
 * the pick. Once it is up, only its activity result may: the climber is
 * reading a list, and the callback's early word carries less (no name).
 */
class CompanionPickSession {
    private var generation = 0
    private var chooserOpen = false
    private var pending: ((PickOutcome) -> Unit)? = null

    /** Starts a pick, ending any earlier one as cancelled. The number names it to every later call. */
    @Synchronized
    fun begin(onResult: (PickOutcome) -> Unit): Int {
        settle(PickOutcome.Cancelled)
        generation += 1
        chooserOpen = false
        pending = onResult
        return generation
    }

    /** True when the chooser may be launched: the pick is current and has none yet. */
    @Synchronized
    fun openChooser(pick: Int): Boolean {
        if (!isCurrent(pick) || chooserOpen) return false
        chooserOpen = true
        return true
    }

    /** The companion callback, or our own timer: counts only until the chooser opens. */
    @Synchronized
    fun settleBeforeChooser(pick: Int, outcome: PickOutcome) {
        if (isCurrent(pick) && !chooserOpen) settle(outcome)
    }

    /** The chooser's activity result, or a chooser that would not launch. */
    @Synchronized
    fun settleChooser(pick: Int, outcome: PickOutcome) {
        if (isCurrent(pick)) settle(outcome)
    }

    /** The climber left the picker, or the module is going away. True when the chooser is still on screen. */
    @Synchronized
    fun cancel(): Boolean {
        val leavesChooser = pending != null && chooserOpen
        settle(PickOutcome.Cancelled)
        return leavesChooser
    }

    private fun isCurrent(pick: Int) = pick == generation && pending != null

    private fun settle(outcome: PickOutcome) {
        val callback = pending ?: return
        pending = null
        callback(outcome)
    }

    companion object {
        // CompanionDeviceManager.RESULT_* (Android 13+), hidden from the SDK.
        private const val RESULT_DISCOVERY_TIMEOUT = 2
        private const val RESULT_INTERNAL_ERROR = 3

        /** What a chooser that closed without a device means, from its activity result code. */
        fun outcomeForResult(resultCode: Int): PickOutcome = when (resultCode) {
            RESULT_DISCOVERY_TIMEOUT -> PickOutcome.NoneFound
            RESULT_INTERNAL_ERROR -> PickOutcome.Failed
            else -> PickOutcome.Cancelled
        }

        /** The associated addresses nobody needs any more, as Android spells them. */
        fun staleAssociations(associated: List<String>, keep: List<String>): List<String> {
            val kept = keep.mapTo(HashSet()) { it.uppercase() }
            return associated.filter { it.uppercase() !in kept }
        }
    }
}
