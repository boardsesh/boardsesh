package com.boardsesh.videointake

import android.content.Context
import android.net.Uri
import java.io.IOException

internal sealed interface LinkAnswer {
    /** [isNew]: this holder didn't have it yet. */
    data class Linked(val isNew: Boolean) : LinkAnswer
    data class Refused(val reason: String) : LinkAnswer
}

/** The videos that stay linked, for every account on the phone. Safe from any thread. */
internal class LinkDesk(private val desk: PickDesk) {
    companion object {
        const val CLOUD = "cloud"
        const val ROOM = "room"
        const val UNSUPPORTED = "unsupported"
    }

    /** In the order of [uris], which belong to a pick that is still open. */
    fun link(context: Context, holder: String, uris: List<Uri>): List<LinkAnswer> =
        change(context) { ledger, grants, picked ->
            val key = PickRecord.ownerKey(holder)
            val places = uris.associate { it.toString() to placeOf(it) }
            val candidates = places.filterValues { it == VideoPlace.PHONE }.keys
            val before = ledger.read()
            // Written down before anybody relies on it: whatever ends the app here leaves too much in the list,
            // and never a link whose permission is given back at the next start.
            val asked = before.adding(key, candidates)
            if (asked != before) ledger.write(asked)
            var used = used(grants, before, picked)
            val kept = grants.keep(candidates)
            // Not kept because nothing more fits, or because it wasn't offered.
            val unkept = if (grants.count >= PhoneGrants.limit) ROOM else UNSUPPORTED
            val own = before.heldBy(key).toSet()
            val answers = places.mapValues { (uri, place) ->
                when {
                    place == VideoPlace.CLOUD -> LinkAnswer.Refused(CLOUD)
                    place == VideoPlace.UNKNOWN -> LinkAnswer.Refused(UNSUPPORTED)
                    uri !in kept -> LinkAnswer.Refused(unkept)
                    uri in before.uris -> LinkAnswer.Linked(isNew = uri !in own)
                    used >= PhoneGrants.most -> LinkAnswer.Refused(ROOM)
                    else -> LinkAnswer.Linked(isNew = true).also { used += 1 }
                }
            }
            val after = before.adding(key, answers.filterValues { it is LinkAnswer.Linked }.keys)
            if (after != asked) ledger.write(after)
            uris.map { answers.getValue(it.toString()) }
        }

    /** For a video that the app saved itself. It needs no permission and takes no room. */
    fun remember(context: Context, holder: String, uri: Uri) = change(context) { ledger, _, _ ->
        val before = ledger.read()
        val after = before.adding(PickRecord.ownerKey(holder), listOf(uri.toString()))
        if (after != before) ledger.write(after)
    }

    fun held(context: Context, holder: String): List<String> = change(context) { ledger, _, _ ->
        ledger.read().heldBy(PickRecord.ownerKey(holder))
    }

    /** The video itself stays where it is, always. */
    fun forget(context: Context, holder: String, links: List<String>) = change(context) { ledger, grants, picked ->
        val before = ledger.read()
        val after = before.removing(PickRecord.ownerKey(holder), links)
        if (after == before) return@change
        // First, because a permission that nobody remembers takes room until the next start. Not while a line can't
        // be read: it may be the link of another holder to the same video.
        if (before.unread.isEmpty()) (before.uris - after.uris - picked).forEach(grants::giveBack)
        ledger.write(after)
    }

    fun room(context: Context): Map<String, Int> = change(context) { ledger, grants, picked ->
        mapOf("used" to used(grants, ledger.read(), picked), "most" to PhoneGrants.most)
    }

    /** All that Android counts, less what goes when the open picks are over. */
    private fun used(grants: PhoneGrants, record: LinkRecord, picked: Set<String>): Int =
        grants.all().count { it !in picked || it in record.uris }

    private fun placeOf(uri: Uri): VideoPlace =
        if (LinkRecord.canHold(uri.toString())) VideoPlace.of(uri) else VideoPlace.UNKNOWN

    private fun <Outcome> change(
        context: Context,
        work: (LinkLedger, PhoneGrants, picked: Set<String>) -> Outcome,
    ): Outcome = try {
        desk.exclusively(context, work)
    } catch (_: IOException) {
        throw LibraryException(
            if (IntakeFiles(context.cacheDir).isFull()) LibraryFailure.FULL else LibraryFailure.UNAVAILABLE,
        )
    }
}
