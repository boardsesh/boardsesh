package com.boardsesh.videointake

import java.io.Closeable
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.Executor

/** One picked video. */
internal interface VideoSource {
    val bytes: Long?

    /** [onStop] takes what ends a call that hangs. It runs on another thread, at most once. */
    fun open(onStop: (() -> Unit) -> Unit): OpenVideo
}

// What a provider lists can be rounded, or belong to another version of the video.
private const val LISTED_SIZE_TOLERANCE = 0.01

/** [length] is what the open file promises, null when it doesn't, as with a pipe. */
internal class OpenVideo(val stream: InputStream, val length: Long?, val extension: String) : Closeable {
    override fun close() = stream.close()
}

internal data class LoadedVideo(val file: File, val bytes: Long)

internal sealed interface LoadResult {
    data class Loaded(val video: LoadedVideo) : LoadResult
    data class Failed(val failure: IntakeFailure) : LoadResult
}

/** The picked videos of every open job, and the loads that are under way. Safe from any thread. */
internal class IntakeLoads(
    private val files: IntakeFiles,
    private val executor: Executor,
    private val errnoOf: (Throwable) -> Int?,
    private val isOffline: () -> Boolean,
    private val nowMs: () -> Long,
    private val report: (job: String, index: Int, fraction: Double?, bytes: Long) -> Unit,
) {
    private data class Key(val job: String, val index: Int)

    private class Load(val key: Key, caller: (LoadResult) -> Unit) {
        val callers = mutableListOf(caller)
        @Volatile var isOver = false
        var stop: (() -> Unit)? = null
    }

    private val lock = Any()
    private val jobs = HashMap<String, List<VideoSource>>()
    private val running = HashMap<Key, Load>()

    /** Where a stream without an exact length ended too early. */
    private val shortEnds = HashMap<Key, Long>()

    fun open(job: String, sources: List<VideoSource>) = synchronized(lock) { jobs[job] = sources }

    fun load(job: String, index: Int, settle: (LoadResult) -> Unit) {
        val key = Key(job, index)
        val (source, load) = synchronized(lock) {
            val source = jobs[job]?.getOrNull(index)
            val current = running[key]
            when {
                source == null -> null
                current != null -> {
                    current.callers += settle
                    return
                }
                else -> source to Load(key, settle).also { running[key] = it }
            }
        } ?: return settle(LoadResult.Failed(IntakeFailure.LOST))
        executor.execute { run(source, load) }
    }

    fun cancel(job: String, index: Int? = null) {
        val loads = synchronized(lock) {
            running.values.filter { it.key.job == job && (index == null || it.key.index == index) }
        }
        for (load in loads) {
            // Settle first: a provider that hangs may never notice.
            finish(load, LoadResult.Failed(IntakeFailure.CANCELLED))
            synchronized(lock) { load.stop.also { load.stop = null } }?.invoke()
        }
    }

    fun release(job: String) {
        synchronized(lock) {
            jobs.remove(job)
            shortEnds.keys.removeAll { it.job == job }
        }
        cancel(job)
        files.remove(job)
    }

    fun releaseAll(): List<String> {
        val open = synchronized(lock) { jobs.keys.toList() }
        open.forEach(::release)
        return open
    }

    private fun run(source: VideoSource, load: Load) {
        if (load.isOver) return
        var partial: File? = null
        val result = try {
            val folder = files.folderOf(load.key.job) ?: throw IntakeException(IntakeFailure.LOST)
            files.checkRoom(source.bytes)
            if (!folder.isDirectory && !folder.mkdirs() && !folder.isDirectory) {
                throw IOException()
            }
            val id = IntakeFiles.newId()
            val writing = File(folder, "$id.part").also { partial = it }
            source.open { stop -> stopWith(load, stop) }.use { video ->
                val bytes = copy(video, source.bytes, writing, load)
                val file = File(folder, "$id.${video.extension}")
                if (!writing.renameTo(file)) throw IOException()
                partial = file
                LoadResult.Loaded(LoadedVideo(file, bytes))
            }
        } catch (failure: Exception) {
            LoadResult.Failed(reasonFor(failure))
        }
        val isKept = finish(load, result) && result is LoadResult.Loaded
        if (isKept) return
        partial?.delete()
        // A release may have removed the folder before this load made it again.
        if (synchronized(lock) { load.key.job !in jobs }) files.remove(load.key.job)
    }

    /** An exception that doesn't tell leaves the state of the phone as the likely reason. */
    private fun reasonFor(failure: Exception): IntakeFailure =
        IntakeFailure.classify(failure, errnoOf) ?: when {
            files.isFull() -> IntakeFailure.FULL
            isOffline() -> IntakeFailure.OFFLINE
            else -> IntakeFailure.UNREADABLE
        }

    private fun copy(video: OpenVideo, size: Long?, target: File, load: Load): Long {
        val total = video.length ?: size
        val throttle = ProgressThrottle()
        val buffer = ByteArray(256 * 1024)
        var copied = 0L
        var checkAt = IntakeFiles.CHECK_EVERY
        target.outputStream().use { output ->
            while (true) {
                val count = video.stream.read(buffer)
                if (load.isOver) throw IntakeException(IntakeFailure.CANCELLED)
                if (count < 0) break
                output.write(buffer, 0, count)
                copied += count
                if (copied >= checkAt) {
                    // Another copy, or another app, can have used what was free at the start.
                    files.checkRoom(total?.let { maxOf(0, it - copied) })
                    checkAt = copied + IntakeFiles.CHECK_EVERY
                }
                if (throttle.isDue(nowMs())) {
                    report(load.key.job, load.key.index, ProgressThrottle.fraction(copied, total), copied)
                }
            }
        }
        // A provider that loses its connection can end the stream early without saying so.
        val least = video.length ?: size?.let { it - (it * LISTED_SIZE_TOLERANCE).toLong() } ?: 1
        if (copied < maxOf(1, least) && !(video.length == null && endsThereAgain(load.key, copied))) throw IOException()
        return copied
    }

    /** A lost connection hardly cuts off at the same byte twice. Then the listed size was of another version. */
    private fun endsThereAgain(key: Key, copied: Long): Boolean = synchronized(lock) {
        val isSame = copied > 0 && shortEnds[key] == copied
        if (key.job in jobs) shortEnds[key] = copied
        isSame
    }

    private fun stopWith(load: Load, stop: () -> Unit) {
        val isLate = synchronized(lock) {
            if (!load.isOver) load.stop = stop
            load.isOver
        }
        if (isLate) stop()
    }

    /** False when it was over already. Whoever ends it first decides what its callers hear. */
    private fun finish(load: Load, result: LoadResult): Boolean {
        val callers = synchronized(lock) {
            if (load.isOver) return false
            load.isOver = true
            if (running[load.key] === load) running.remove(load.key)
            load.callers.toList().also { load.callers.clear() }
        }
        callers.forEach { it(result) }
        return true
    }
}
