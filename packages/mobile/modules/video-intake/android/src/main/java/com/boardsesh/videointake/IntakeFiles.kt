package com.boardsesh.videointake

import java.io.File
import java.util.UUID

/** `cache/VideoIntake/<job>/<a new id>.<ext>`. No name from the phone's library ends up in a path. */
internal class IntakeFiles(private val cacheDir: File, private val freeBytes: (File) -> Long = { it.usableSpace }) {
    companion object {
        const val RESERVE = 500_000_000L
        private val ID = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")

        fun newId(): String = UUID.randomUUID().toString()

        fun extensionFor(mimeType: String?): String = when (mimeType?.lowercase()) {
            "video/quicktime" -> "mov"
            "video/x-m4v" -> "m4v"
            "video/3gpp", "video/3gpp2" -> "3gp"
            "video/webm" -> "webm"
            "video/x-matroska" -> "mkv"
            else -> "mp4"
        }
    }

    val root = File(cacheDir, "VideoIntake")

    /** null for anything that is not one of our ids, so a job never names a folder outside [root]. */
    fun folderOf(job: String): File? = if (ID.matches(job)) File(root, job) else null

    fun checkRoom(bytes: Long?) {
        if (freeBytes(cacheDir) - (bytes ?: 0) < RESERVE) throw IntakeException(IntakeFailure.FULL)
    }

    /** Files that were moved elsewhere are simply no longer in the folder. */
    fun remove(job: String) {
        folderOf(job)?.deleteRecursively()
    }
}
