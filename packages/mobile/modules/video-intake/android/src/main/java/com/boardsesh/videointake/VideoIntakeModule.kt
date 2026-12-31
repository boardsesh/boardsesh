package com.boardsesh.videointake

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.system.ErrnoException
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.sharedobjects.SharedRef
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

private const val PROGRESS_EVENT = "onVideoIntakeProgress"

class VideoIntakeModule : Module() {
    private val main = Handler(Looper.getMainLooper())

    // As many threads as JS asks for: a load that was cancelled can hang in its provider and must not hold up
    // the next one.
    private val copies = Executors.newCachedThreadPool()
    private var asked: PickDesk.Waiting? = null
    private var isGone = false

    private val context: Context? get() = appContext.reactContext?.applicationContext

    private val loads by lazy {
        IntakeLoads(
            files = IntakeFiles(appContext.cacheDirectory),
            executor = copies,
            errnoOf = { (it as? ErrnoException)?.errno },
            isOffline = { PhoneNetwork.isOffline(context) },
            nowMs = SystemClock::elapsedRealtime,
        ) { job, index, fraction, bytes ->
            sendEvent(PROGRESS_EVENT, mapOf("job" to job, "index" to index, "fraction" to fraction, "bytes" to bytes))
        }
    }

    private val picks by lazy { OpenPicks(loads, VideoPickDesk) }

    override fun definition() = ModuleDefinition {
        Name("BoardseshVideoIntake")

        Events(PROGRESS_EVENT)

        AsyncFunction("readFrameWords") { still: SharedRef<Bitmap>, promise: Promise ->
            FrameWords.read(still.ref, promise)
        }

        OnCreate {
            // While the context is certain to be there.
            picks
            Unit
        }

        AsyncFunction("pick") { owner: String, limit: Int, promise: Promise ->
            val context = context
            try {
                if (context == null) promise.refuse() else copies.execute {
                    val fitting = VideoPickDesk.fitting(context, limit.coerceAtLeast(1))
                    main.post { pick(PickRecord.ownerKey(owner), fitting, promise) }
                }
            } catch (_: RejectedExecutionException) {
                promise.refuse()
            }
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
            picks.release(context, job)
        }

        // Not on the queue that calls this, which every module of the app shares: a provider can take its time.
        AsyncFunction("pending") { owner: String, promise: Promise ->
            val context = context
            try {
                if (context == null) promise.refuse() else copies.execute { pending(context, owner, promise) }
            } catch (_: RejectedExecutionException) {
                promise.refuse()
            }
        }

        OnActivityEntersForeground {
            main.post { VideoPickDesk.settleAbandoned() }
            Unit
        }

        OnDestroy {
            picks.close(context)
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
            promise.refuse()
            return
        }
        val context = activity.applicationContext
        val waiting = VideoPickDesk.ask(activity, owner, limit) { answer ->
            when (answer) {
                is PickAnswer.Chosen -> copies.execute { hand(context, owner, answer.uris, promise) }
                PickAnswer.Dismissed -> promise.resolve(null)
                PickAnswer.Busy -> promise.reject("busy", "Another pick is open", null)
                PickAnswer.Unavailable -> promise.refuse()
            }
        }
        if (waiting != null) asked = waiting
    }

    private fun pending(context: Context, owner: String, promise: Promise) {
        val key = PickRecord.ownerKey(owner)
        val uris = VideoPickDesk.takePending(context, key)
        if (uris.isEmpty()) promise.resolve(null) else hand(context, key, uris, promise)
    }

    private fun hand(context: Context, owner: String, uris: List<Uri>, promise: Promise) {
        val pick = picks.open(context, owner, uris)
        if (pick == null) promise.refuse() else promise.resolve(pick)
    }

    private fun Promise.refuse() = reject("unavailable", "The picker could not be shown", null)
}
