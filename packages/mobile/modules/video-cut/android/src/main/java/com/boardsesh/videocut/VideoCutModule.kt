package com.boardsesh.videocut

import android.net.Uri
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

class VideoCutModule : Module() {
    private val jobs = ConcurrentHashMap<String, Job>()

    override fun definition() = ModuleDefinition {
        Name("BoardseshVideoCut")

        Events("onCutProgress")

        // Synchronous, so a cut can be cancelled before its async call has started.
        Function("reserveCut") {
            val id = UUID.randomUUID().toString()
            jobs[id] = Job()
            id
        }

        AsyncFunction("cut") Coroutine { id: String, sourceUri: String, start: Double, end: Double, muted: Boolean ->
            cut(id, sourceUri, start, end, muted)
        }

        // Safe for an id that has finished: it only drops the reservation.
        Function("cancelCut") { id: String ->
            jobs.remove(id)?.cancel()
            Unit
        }

        OnDestroy {
            jobs.keys.toList().forEach { jobs.remove(it)?.cancel() }
        }
    }

    private suspend fun cut(
        id: String, sourceUri: String, start: Double, end: Double, muted: Boolean
    ): Map<String, Any> {
        val job = jobs[id] ?: throw cancelledError()
        val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
        val output = File(context.cacheDir, "video-cut/${UUID.randomUUID()}.mp4")
        try {
            val cut = withContext(job) {
                val source = localFile(sourceUri, listOf(context.cacheDir, context.filesDir))
                output.parentFile?.mkdirs()
                VideoCutter(context).cut(source, output, start, end, muted) { fraction ->
                    sendEvent("onCutProgress", mapOf("id" to id, "fraction" to fraction))
                }
            }
            return mapOf(
                "uri" to Uri.fromFile(cut.file).toString(),
                "seconds" to cut.clip.seconds,
                "width" to cut.clip.width,
                "height" to cut.clip.height,
                "bytes" to cut.file.length(),
            )
        } catch (failure: Throwable) {
            output.delete()
            throw if (failure is CancellationException || job.isCancelled) cancelledError() else cutError(failure)
        } finally {
            jobs.remove(id)
        }
    }
}
