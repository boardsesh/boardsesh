package com.boardsesh.videointake

import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.CancellationSignal
import android.system.ErrnoException
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

private const val PROGRESS_EVENT = "onVideoOpenProgress"

/** The Android side of library-contract.ts. A climber picks every video, so there is no access to ask for. */
class VideoLibraryModule : Module() {
    private companion object {
        val links = LinkDesk(VideoPickDesk)
    }

    // None of this runs on the queue that calls it, which every module of the app shares.
    private val work = Executors.newCachedThreadPool()

    // A list asks for all of its pictures at once, and each one takes a decoder. Before Android 8.1 it also takes
    // the memory of a whole frame.
    private val pictures = Executors.newFixedThreadPool(if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O_MR1) 1 else 3)
    private val openings = LibraryOpenings()

    override fun definition() = ModuleDefinition {
        Name("BoardseshVideoLibrary")

        Events(PROGRESS_EVENT)

        AsyncFunction("access") { "all" }

        AsyncFunction("ask") { _: Boolean -> mapOf("access" to "all", "chosen" to emptyList<Any>()) }

        AsyncFunction("extend") { mapOf("chosen" to emptyList<Any>(), "skipped" to 0) }

        AsyncFunction("link") { job: String, holder: String, promise: Promise ->
            answer(promise) { context -> link(context, job, holder) }
        }

        AsyncFunction("look") { asked: List<String>, promise: Promise ->
            answer(promise) { context ->
                val reader = VideoLibraryReader(context.contentResolver)
                work.mapSideBySide(asked) { reader.look(Uri.parse(it)).toMap() }
            }
        }

        AsyncFunction("still") { link: String, atMs: Double?, edge: Int, promise: Promise ->
            answer(promise, pictures) { context ->
                val still = VideoStills(context.contentResolver, context.cacheDir).make(Uri.parse(link), atMs, edge)
                mapOf("uri" to Uri.fromFile(still).toString())
            }
        }

        // Nothing is on its way from anywhere, so there is no network to allow and no progress to tell.
        AsyncFunction("open") { handle: String, link: String, _: Boolean, promise: Promise ->
            answer(promise) { context -> open(context, handle, Uri.parse(link)) }
        }

        AsyncFunction("release") { handle: String -> openings.release(handle) }

        AsyncFunction("held") { holder: String, promise: Promise ->
            answer(promise) { context -> links.held(context, holder) }
        }

        AsyncFunction("forget") { holder: String, asked: List<String>, promise: Promise ->
            answer(promise) { context -> links.forget(context, holder, asked) }
        }

        AsyncFunction("room") { promise: Promise -> answer(promise) { context -> links.room(context) } }

        AsyncFunction("save") { key: String, uri: String, takenMs: Double, holder: String, promise: Promise ->
            answer(promise) { context -> save(context, key, uri, takenMs.toLong(), holder) }
        }

        AsyncFunction("saved") { key: String, promise: Promise ->
            answer(promise) { context -> saverFor(context).forget(key) }
        }

        AsyncFunction("makeAlbum") { _: String, promise: Promise -> promise.refuse(LibraryFailure.UNAVAILABLE) }

        AsyncFunction("fillAlbum") { _: String, _: List<String>, _: List<String>, promise: Promise ->
            promise.refuse(LibraryFailure.UNAVAILABLE)
        }

        AsyncFunction("sharedIds") { asked: List<String> -> asked.map { null } }

        AsyncFunction("fromSharedIds") { _: List<String> -> null }

        OnDestroy {
            openings.close()
            // What has begun still ends, above all a save.
            work.shutdown()
            pictures.shutdown()
        }
    }

    private fun link(context: Context, job: String, holder: String): List<Map<String, Any?>> {
        val uris = VideoPickDesk.openPick(job) ?: throw LibraryException(LibraryFailure.UNAVAILABLE)
        val answers = links.link(context, holder, uris)
        val reader = VideoLibraryReader(context.contentResolver)
        val videos = work.mapSideBySide(uris.indices.toList()) { index ->
            if (answers[index] !is LinkAnswer.Linked) return@mapSideBySide null
            // A link that can't be looked at now is of no use later either. It can still be copied, or fail as one.
            runCatching { reader.here(uris[index]) }.getOrNull()
        }
        val unread = uris.indices.filter { (answers[it] as? LinkAnswer.Linked)?.isNew == true && videos[it] == null }
        if (unread.isNotEmpty()) links.forget(context, holder, unread.map { uris[it].toString() })
        return uris.indices.map { index ->
            val video = videos[index]
            val refused = answers[index] as? LinkAnswer.Refused
            if (video != null) {
                mapOf("index" to index, "video" to video.toMap())
            } else {
                mapOf("index" to index, "reason" to (refused?.reason ?: LinkDesk.UNSUPPORTED))
            }
        }
    }

    private fun open(context: Context, handle: String, uri: Uri): Map<String, Any> {
        val signal = openings.begin(handle) ?: throw LibraryException(LibraryFailure.CANCELLED)
        val durationMs = try {
            if (VideoPlace.of(uri) != VideoPlace.PHONE) throw LibraryException(LibraryFailure.UNREADABLE)
            durationOf(context, uri, signal)
        } catch (failure: Exception) {
            // A release makes the phone fail in all kinds of ways.
            if (!openings.isWanted(handle)) throw LibraryException(LibraryFailure.CANCELLED)
            openings.release(handle)
            throw failure
        }
        val scanHandle = openings.ready(handle, signal, uri, durationMs)
            ?: throw LibraryException(LibraryFailure.CANCELLED)
        return mapOf("uri" to uri.toString(), "durationMs" to durationMs, "isCopy" to false, "scanHandle" to scanHandle)
    }

    /** Of a video that can really be opened. */
    private fun durationOf(context: Context, uri: Uri, signal: CancellationSignal): Long {
        // First, because opening one that is left only in the cloud would fetch it from there.
        val video = VideoLibraryReader(context.contentResolver, signal).here(uri)
        // A MediaStore row can round off a frame. Cuts and breaks use the opened movie's own timeline.
        VideoFrames(context.contentResolver, signal).measure(uri)?.let { return it.measures.durationMs }
        // The player can support formats the metadata retriever does not. Still verify the original opens.
        openPatiently { context.contentResolver.openAsFilmed(uri, signal) }.close()
        return video.measures.durationMs
    }

    private fun save(context: Context, key: String, uri: String, takenMs: Long, holder: String): Map<String, Any?> {
        val source = OwnFiles.find(uri, listOf(context.cacheDir, context.filesDir))
            ?: throw LibraryException(LibraryFailure.UNREADABLE)
        val saved = try {
            saverFor(context).save(key, source, takenMs)
        } catch (failure: Exception) {
            throw LibraryException(LibraryFailure.ofSave(failure, source.isFile, ::errnoOf))
        }
        links.remember(context, holder, Uri.parse(saved))
        // The start of the take, which the caller knows best. Android lists the date that the file has inside.
        return VideoLibraryReader(context.contentResolver).here(Uri.parse(saved)).copy(takenMs = takenMs).toMap()
    }

    private fun errnoOf(failure: Throwable): Int? = (failure as? ErrnoException)?.errno

    private fun saverFor(context: Context): VideoSaver {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) throw LibraryException(LibraryFailure.UNAVAILABLE)
        return VideoSaver(
            MediaStoreGallery(context.contentResolver, context.packageName),
            SaveJournal(File(context.noBackupFilesDir, "video-saves")),
            IntakeFiles(context.cacheDir)::checkRoom,
            MediaStoreGallery::nameFor,
        )
    }

    private fun answer(promise: Promise, on: ExecutorService = work, ask: (Context) -> Any?) {
        val context = appContext.reactContext?.applicationContext
        try {
            if (context == null) throw RejectedExecutionException()
            on.execute {
                val result = try {
                    ask(context)
                } catch (failure: Exception) {
                    promise.refuse(LibraryFailure.of(failure, ::errnoOf))
                    return@execute
                }
                promise.resolve(if (result is Unit) null else result)
            }
        } catch (_: RejectedExecutionException) {
            promise.refuse(LibraryFailure.UNAVAILABLE)
        }
    }

    private fun Promise.refuse(failure: LibraryFailure) = reject(failure.code, "The library did not answer", null)
}
