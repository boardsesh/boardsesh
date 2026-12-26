package com.boardsesh.videocut

import android.net.Uri
import android.view.View
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

internal class FrameRecord : Record {
    @Field val width: Int = 0
    @Field val height: Int = 0
    @Field val fill: Boolean = true
    @Field val focusX: Double = 0.5
    @Field val focusY: Double = 0.5

    fun toFrame() = VideoFrame(width, height, fill, focusX, focusY)
}

internal class LayerRecord : Record {
    @Field val imageUri: String = ""
    @Field val centerX: Double = 0.5
    @Field val centerY: Double = 0.5
    @Field val width: Double = 0.0
    @Field val rotationDegrees: Double = 0.0
    @Field val startSeconds: Double = 0.0
    @Field val endSeconds: Double? = null

    fun toLayer() = VideoLayer(imageUri, centerX, centerY, width, rotationDegrees, startSeconds, endSeconds)
}

private class ReservedCut {
    val job = Job()
    @Volatile var maxBytes: Long? = null
    @Volatile var opening: VideoOpening? = null
    @Volatile var zoom: Double = 1.0
}

class VideoCutModule : Module() {
    private val cuts = ConcurrentHashMap<String, ReservedCut>()

    override fun definition() = ModuleDefinition {
        Name("BoardseshVideoCut")

        Events("onCutProgress")

        // Synchronous, so a cut can be cancelled before its async call has started.
        Function("reserveCut") {
            val id = UUID.randomUUID().toString()
            cuts[id] = ReservedCut()
            id
        }

        // Before `cut` or `edit`. Its own function and not one more argument for those: a build that
        // doesn't know the limit refuses the argument, while JS can see that this function is missing.
        Function("limitCut") { id: String, maxBytes: Long ->
            cuts[id]?.maxBytes = maxBytes
        }

        // Before `edit`, and its own function for the same reason. JS never asks a build without it for one.
        Function("openWith") { id: String, imageUri: String, seconds: Double ->
            cuts[id]?.opening = VideoOpening(imageUri, seconds)
        }

        // Before `edit`, and its own function for the same reason: one more field in the frame would be left out
        // in silence by a build that doesn't know it.
        Function("zoomTo") { id: String, zoom: Double ->
            cuts[id]?.zoom = zoom
        }

        AsyncFunction("cut") Coroutine { id: String, sourceUri: String, start: Double, end: Double, muted: Boolean ->
            cut(id, sourceUri, start, end, muted, VideoEdit())
        }

        // Its own function and not more arguments for `cut`: JS tells by its presence whether this
        // build can draw layers. An older build refuses more arguments, but not in a way JS can tell apart.
        AsyncFunction("edit") Coroutine {
            id: String, sourceUri: String, start: Double, end: Double, muted: Boolean,
            frame: FrameRecord?, layers: List<LayerRecord> ->
            cut(id, sourceUri, start, end, muted, VideoEdit(frame?.toFrame(), layers.map(LayerRecord::toLayer)))
        }

        AsyncFunction("snapshotView") Coroutine { tag: Int, width: Int ->
            snapshotView(tag, width)
        }

        // Safe for an id that has finished: it only drops the reservation.
        Function("cancelCut") { id: String ->
            cuts.remove(id)?.job?.cancel()
            Unit
        }

        OnDestroy {
            cuts.keys.toList().forEach { cuts.remove(it)?.job?.cancel() }
        }
    }

    private suspend fun cut(
        id: String, sourceUri: String, start: Double, end: Double, muted: Boolean, edit: VideoEdit
    ): Map<String, Any> {
        val reserved = cuts[id] ?: throw cancelledError()
        val job = reserved.job
        val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
        val output = File(context.cacheDir, "video-cut/${UUID.randomUUID()}.mp4")
        try {
            val cut = withContext(job) {
                val source = cutSource(context, sourceUri)
                output.parentFile?.mkdirs()
                val whole = edit.copy(frame = edit.frame?.copy(zoom = reserved.zoom), opening = reserved.opening)
                VideoCutter(context).cut(source, output, start, end, muted, whole, reserved.maxBytes) { fraction ->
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
            cuts.remove(id)
        }
    }

    private suspend fun snapshotView(tag: Int, width: Int): Map<String, Any> {
        val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
        val output = File(context.cacheDir, "view-snapshot/${UUID.randomUUID()}.png")
        try {
            val picture = withContext(Dispatchers.Main) {
                val view = appContext.findView<View>(tag) ?: throw snapshotError("The view is not on the screen")
                drawView(view, width)
            }
            withContext(Dispatchers.IO) { picture.writePng(output) }
            return mapOf("uri" to Uri.fromFile(output).toString(), "width" to picture.width, "height" to picture.height)
        } catch (failure: Throwable) {
            output.delete()
            throw cutError(failure, plain = "ERR_SNAPSHOT")
        }
    }
}
