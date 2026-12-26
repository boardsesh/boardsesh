package com.boardsesh.videointake

import android.content.Context
import android.net.Uri

/** The picks that JS knows of, from the answer of the picker until their release. Safe from any thread. */
internal class OpenPicks(private val loads: IntakeLoads, private val desk: PickDesk) {
    private val held = HashMap<String, List<Uri>>()
    private var isClosed = false

    /** What JS hears about the pick. null when JS is gone: the pick then waits for its owner in the ledger. */
    fun open(context: Context, owner: String, uris: List<Uri>): Map<String, Any>? {
        val videos = uris.map { PickedVideo(context.contentResolver, it) }
        // Asks the providers, which can take long enough for JS to go away.
        val items = videos.mapIndexed { index, video -> video.details.toItem(index) }
        val job = IntakeFiles.newId()
        val isOpen = synchronized(this) {
            if (!isClosed) {
                held[job] = uris
                loads.open(job, videos)
                desk.opened(job, uris)
            }
            !isClosed
        }
        if (isOpen) return mapOf("job" to job, "items" to items)
        desk.keep(context, owner, uris)
        return null
    }

    /** Also for a job that isn't open: after a reload its files can still be there. */
    fun release(context: Context?, job: String) {
        loads.release(job)
        desk.closed(job)
        val uris = synchronized(this) { held.remove(job) } ?: return
        if (context != null) desk.release(context, uris)
    }

    fun close(context: Context?) {
        val open = synchronized(this) {
            isClosed = true
            held.keys.toList()
        }
        open.forEach { release(context, it) }
    }
}
