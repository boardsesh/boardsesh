package com.boardsesh.videointake

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.system.ErrnoException
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

private const val PROGRESS_EVENT = "onVideoIntakeProgress"

class VideoIntakeModule : Module() {
    private val main = Handler(Looper.getMainLooper())

    // As many threads as JS asks for: a load that was cancelled can hang in its provider and must not hold up
    // the next one.
    private val copies = Executors.newCachedThreadPool()
    private val held = ConcurrentHashMap<String, List<Uri>>()
    private var asked: VideoPickDesk.Waiting? = null
    private var isGone = false

    private val context: Context? get() = appContext.reactContext?.applicationContext

    private val loads by lazy {
        IntakeLoads(
            files = IntakeFiles(appContext.cacheDirectory),
            executor = copies,
            errnoOf = { (it as? ErrnoException)?.errno },
            nowMs = SystemClock::elapsedRealtime,
        ) { job, index, fraction, bytes ->
            sendEvent(PROGRESS_EVENT, mapOf("job" to job, "index" to index, "fraction" to fraction, "bytes" to bytes))
        }
    }

    override fun definition() = ModuleDefinition {
        Name("BoardseshVideoIntake")

        Events(PROGRESS_EVENT)

        AsyncFunction("pick") { owner: String, limit: Int, promise: Promise ->
            main.post { pick(PickRecord.ownerKey(owner), limit.coerceAtLeast(1), promise) }
            Unit
        }

        AsyncFunction("load") { job: String, index: Int, promise: Promise ->
            loads.load(job, index) { result ->
                when (result) {
                    is LoadResult.Loaded -> promise.resolve(
                        mapOf("uri" to Uri.fromFile(result.video.file).toString(), "bytes" to result.video.bytes),
                    )
                    is LoadResult.Failed -> promise.reject(result.failure.code, "The video did not load", null)
                }
            }
        }

        AsyncFunction("cancel") { job: String, index: Int? ->
            loads.cancel(job, index)
        }

        AsyncFunction("release") { job: String ->
            loads.release(job)
            letGo(job)
        }

        AsyncFunction("pending") { owner: String ->
            val uris = context?.let { VideoPickDesk.takePending(it, PickRecord.ownerKey(owner)) }.orEmpty()
            if (uris.isEmpty()) null else start(uris)
        }

        OnActivityEntersForeground {
            main.post { VideoPickDesk.settleAbandoned() }
            Unit
        }

        OnDestroy {
            loads.releaseAll().forEach(::letGo)
            main.post {
                isGone = true
                // Its answer now goes the same way as one after a restart.
                VideoPickDesk.forget(asked)
                copies.shutdown()
            }
            Unit
        }
    }

    private fun pick(owner: String, limit: Int, promise: Promise) {
        val activity = appContext.currentActivity
        if (isGone || activity == null) {
            promise.reject("unavailable", "The picker could not be shown", null)
            return
        }
        val waiting = VideoPickDesk.ask(activity, owner, limit) { answer ->
            when (answer) {
                is PickAnswer.Chosen -> copies.execute { promise.resolve(start(answer.uris)) }
                PickAnswer.Dismissed -> promise.resolve(null)
                PickAnswer.Busy -> promise.reject("busy", "Another pick is open", null)
                PickAnswer.Unavailable -> promise.reject("unavailable", "The picker could not be shown", null)
            }
        }
        if (waiting != null) asked = waiting
    }

    private fun start(uris: List<Uri>): Map<String, Any> {
        val resolver = requireNotNull(context).contentResolver
        val job = IntakeFiles.newId()
        val videos = uris.map { PickedVideo(resolver, it) }
        held[job] = uris
        loads.open(job, videos)
        return mapOf("job" to job, "items" to videos.mapIndexed { index, video -> video.details.toItem(index) })
    }

    /** Not only for a job that is open: after a reload its files can still be there. */
    private fun letGo(job: String) {
        val uris = held.remove(job) ?: return
        context?.let { VideoPickDesk.release(it, uris) }
    }
}
