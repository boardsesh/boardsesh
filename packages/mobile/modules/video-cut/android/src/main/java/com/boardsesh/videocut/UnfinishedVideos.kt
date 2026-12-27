package com.boardsesh.videocut

import android.content.Context
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Where videos are written until they are whole. Only then do they move to the folder that JS gets them from. So what
 * is left of an app that was killed, or of a codec that hung, is never taken for a video, and can go at any time.
 *
 * For the process and not for a module: a reload of JS makes a new module while the old one is still writing.
 */
internal object UnfinishedVideos {
    private val written = ConcurrentHashMap.newKeySet<File>()

    private fun folder(cache: File) = File(cache, "video-cut-unfinished")

    fun start(context: Context): File {
        val file = File(folder(context.cacheDir), "${UUID.randomUUID()}.mp4")
        // Before it exists, or a sweep could come in between.
        written.add(file)
        file.parentFile?.mkdirs()
        return file
    }

    /** Gives the whole video its place. */
    fun finish(context: Context, file: File): File {
        val whole = File(context.cacheDir, "video-cut/${file.name}")
        whole.parentFile?.mkdirs()
        if (!file.renameTo(whole)) throw IOException("The finished video can't be moved")
        written.remove(file)
        return whole
    }

    fun drop(file: File) {
        file.delete()
        written.remove(file)
    }

    /** Deletes what nobody in this process is writing. */
    fun sweep(cache: File) {
        folder(cache).listFiles().orEmpty().filter { it !in written }.forEach { it.delete() }
    }
}
