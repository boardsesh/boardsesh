package com.boardsesh.videointake

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.net.Uri
import android.os.SystemClock
import java.io.File
import java.io.IOException

internal sealed interface PickAnswer {
    data class Chosen(val uris: List<Uri>) : PickAnswer
    data object Dismissed : PickAnswer
    data object Busy : PickAnswer
    data object Unavailable : PickAnswer
}

/** The one of this process. [VideoPickActivity] can only find it here. */
internal object VideoPickDesk : PickDesk()

/**
 * Between whoever asked for a pick and [VideoPickActivity], for the whole process: the activity can be made
 * again, and the module too, while the phone's picker is in front. An answer that finds nobody is written down.
 */
internal open class PickDesk {
    private companion object {
        const val OPENS_WITHIN_MS = 3_000L
    }

    class Waiting(val pick: String, val askedAt: Long, val answer: (PickAnswer) -> Unit) {
        var hasOpened = false
    }

    private var waiting: Waiting? = null
    private var isScreenThere = false
    private var ledger: PickLedger? = null
    private val open = HashMap<String, List<Uri>>()

    /**
     * No more than Android can keep a permission for: one too many would cost the climber their oldest link. Can
     * wait for a link that is being written, so not on the main thread.
     */
    fun fitting(context: Context, limit: Int): Int =
        exclusively(context) { _, grants, _ -> limit.coerceAtMost(PhoneGrants.limit - grants.count) }

    /** The returned one can be handed to [forget]. [limit] is what [fitting] said. Main thread. */
    fun ask(activity: Activity, owner: String, limit: Int, answer: (PickAnswer) -> Unit): Waiting? {
        settleAbandoned()
        if (waiting != null) {
            answer(PickAnswer.Busy)
            return null
        }
        if (limit < 1) {
            answer(PickAnswer.Unavailable)
            return null
        }
        val asked = Waiting(IntakeFiles.newId(), SystemClock.elapsedRealtime(), answer)
        waiting = asked
        try {
            activity.startActivity(VideoPickActivity.intent(activity, asked.pick, owner, limit))
        } catch (_: ActivityNotFoundException) {
            settle(PickAnswer.Unavailable)
        } catch (_: SecurityException) {
            settle(PickAnswer.Unavailable)
        }
        return asked
    }

    fun forget(asked: Waiting?) {
        if (asked != null && waiting === asked) waiting = null
    }

    /** Whether somebody still waits for this new screen. Main thread. */
    fun screenOpened(pick: String): Boolean {
        val asked = waiting?.takeIf { it.pick == pick } ?: return false
        asked.hasOpened = true
        return true
    }

    fun screenIsThere(isThere: Boolean) {
        isScreenThere = isThere
    }

    /**
     * The app is in front again. The screen of the pick can be gone without a word by then, for instance when
     * the task was cleared, and a pick that waits for it would keep every later one out. Main thread.
     */
    fun settleAbandoned() {
        val asked = waiting ?: return
        val isOpening = !asked.hasOpened && SystemClock.elapsedRealtime() - asked.askedAt < OPENS_WITHIN_MS
        if (!isScreenThere && !isOpening) settle(PickAnswer.Dismissed)
    }

    /** From the screen of the pick, once. Main thread. */
    fun answered(context: Context, pick: String, owner: String, answer: PickAnswer) {
        isScreenThere = false
        if (answer is PickAnswer.Chosen) hold(context, answer.uris)
        if (waiting?.pick == pick) {
            settle(answer)
            return
        }
        if (answer is PickAnswer.Chosen) keep(context, owner, answer.uris)
    }

    /** Writes down a pick that nobody can take now, for [takePending]. Its permissions stay held. */
    fun keep(context: Context, owner: String, uris: List<Uri>) {
        val pending = PendingPick(owner, System.currentTimeMillis(), uris.map(Uri::toString))
        val replaced = update(context) { it.copy(pending = pending) to it.pending?.uris.orEmpty() }
        release(context, replaced.map(Uri::parse))
    }

    /** The pick that outlived the app, for its owner and only once. */
    fun takePending(context: Context, owner: String): List<Uri> {
        val now = System.currentTimeMillis()
        return update(context) { record ->
            val found = record.pending?.takeIf { it.owner == owner && !it.isOld(now) }
            (if (found == null) record else record.copy(pending = null)) to found?.uris.orEmpty()
        }.map(Uri::parse)
    }

    /** A pick that JS knows of, so that the library's module can find its videos. */
    fun opened(job: String, uris: List<Uri>) = synchronized(this) { open[job] = uris }

    fun closed(job: String) {
        synchronized(this) { open.remove(job) }
    }

    fun openPick(job: String): List<Uri>? = synchronized(this) { open[job] }

    /** Whatever reads or changes the lasting links. No pick begins or ends meanwhile. [picked] is what they hold. */
    fun <Outcome> exclusively(
        context: Context,
        work: (links: LinkLedger, grants: PhoneGrants, picked: Set<String>) -> Outcome,
    ): Outcome = synchronized(this) {
        // Also gives back what the last run of the app held, so that it isn't counted.
        val picked = update(context) { it to it.grants.toSet() }
        work(linksOf(context), PhoneGrants(context.contentResolver), picked)
    }

    /** Gives back the permission for these, unless another pick or a lasting link holds the same video. */
    fun release(context: Context, uris: List<Uri>) {
        if (uris.isEmpty()) return
        giveBack(context, update(context) { it.releasing(uris.map(Uri::toString)) })
    }

    private fun settle(answer: PickAnswer) {
        val asked = waiting
        waiting = null
        asked?.answer?.invoke(answer)
    }

    /** Best effort: with it a video stays readable until [release], without it as long as the phone allows. */
    private fun hold(context: Context, uris: List<Uri>) {
        // Written down first. The first look at the ledger also gives back what the last run of the app held,
        // which can be the same video.
        exclusively(context) { _, grants, _ ->
            val picked = uris.map(Uri::toString)
            update(context) { it.adding(picked) to Unit }
            grants.keep(picked)
            Unit
        }
    }

    private fun giveBack(context: Context, uris: Set<String>) {
        if (uris.isEmpty()) return
        val links = try {
            linksOf(context).read()
        } catch (_: IOException) {
            // One permission too many does no harm. One too few takes a video away from the climber.
            return
        }
        // Any of these can be the link on a line that can't be read. [giveBackForgotten] gets to them later.
        if (links.unread.isNotEmpty()) return
        val grants = PhoneGrants(context.contentResolver)
        (uris - links.uris).forEach(grants::giveBack)
    }

    /**
     * Those that nobody has written down, for instance because the phone was full at the time. They would take
     * their room for good. Only when both lists tell all there is: the one that can't be read may be a link.
     */
    private fun giveBackForgotten(context: Context, picks: PickRecord) {
        val links = try {
            linksOf(context).read()
        } catch (_: IOException) {
            return
        }
        if (links.unread.isNotEmpty()) return
        val grants = PhoneGrants(context.contentResolver)
        (grants.ofVideos() - links.uris - picks.grants.toSet()).forEach(grants::giveBack)
    }

    private fun linksOf(context: Context) = LinkLedger(File(context.noBackupFilesDir, "video-links"))

    private fun <Outcome> update(context: Context, change: (PickRecord) -> Pair<PickRecord, Outcome>): Outcome =
        synchronized(this) {
            val current = ledger ?: PickLedger(File(context.noBackupFilesDir, "video-intake")).also { opened ->
                ledger = opened
                val isWhole = opened.isWhole()
                val (record, leftOver) = opened.read().afterRestart(System.currentTimeMillis())
                opened.write(record)
                giveBack(context, leftOver)
                if (isWhole) giveBackForgotten(context, record)
            }
            val before = current.read()
            val (after, outcome) = change(before)
            if (after != before) current.write(after)
            outcome
        }
}
