package com.boardsesh.attemptstorage

import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.net.URI
import java.security.MessageDigest

internal enum class AttemptFailure {
    UNAVAILABLE, PERMISSION, NO_SPACE, PENDING, TRANSFER,
}

internal class AttemptException(val failure: AttemptFailure) : Exception()

internal fun failed(failure: AttemptFailure): Nothing = throw AttemptException(failure)

private const val ID = "[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}"

/** Expo FS and VideoCut both need filesDir. The SecureStore backup allowlist
 * includes only shared preferences on both cloud backup and device transfer. */
internal class AttemptFiles(private val filesDir: File, val owner: String) {
    companion object {
        private val account = Regex("[a-f0-9]{64}")
        private val document = Regex("$ID[.](mp4|[0-9]{1,16}[.]json)")

        fun accepts(name: String): Boolean = document.matches(name)

        // A new edit can change revision before the previous sidecar finishes.
        fun removalTargets(name: String, documents: Set<String>): List<String> {
            if (!accepts(name)) failed(AttemptFailure.PERMISSION)
            val partials = if (name.endsWith(".mp4")) {
                val prefix = ".partial-" + name.removeSuffix("mp4")
                documents.filter { it.startsWith(prefix) && it.endsWith(".json") && accepts(it.removePrefix(".partial-")) }
            } else emptyList()
            return partials + listOf(".partial-$name", name)
        }

        fun transfer(input: InputStream, output: OutputStream? = null, limit: Long = Long.MAX_VALUE): String {
            val digest = MessageDigest.getInstance("SHA-256")
            val buffer = ByteArray(256 * 1024)
            var total = 0L
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                total += count
                if (total > limit) failed(AttemptFailure.TRANSFER)
                digest.update(buffer, 0, count)
                output?.write(buffer, 0, count)
            }
            return digest.digest().joinToString("") { "%02x".format(it) }
        }

        fun checksum(source: File): String = source.inputStream().use { transfer(it) }
    }

    val root = File(filesDir, "attempt-archive")
    val directory = File(root, owner)
    val grant = File(root, ".tree-$owner")

    init {
        if (!account.matches(owner) || root.canonicalFile.parentFile != filesDir.canonicalFile ||
            directory.canonicalFile != File(root.canonicalFile, owner)
        ) failed(AttemptFailure.PERMISSION)
        if (!directory.isDirectory && !directory.mkdirs() && !directory.isDirectory) {
            failed(AttemptFailure.UNAVAILABLE)
        }
    }

    fun movie(id: String): File {
        val name = "$id.mp4"
        if (!accepts(name)) failed(AttemptFailure.PERMISSION)
        val file = File(directory, name)
        if (file.canonicalFile != File(directory.canonicalFile, name) || !file.isFile) {
            failed(AttemptFailure.PERMISSION)
        }
        return file
    }

    fun local(uri: String): File {
        val file = File(URI(uri)).canonicalFile
        if (!file.path.startsWith(directory.canonicalPath + File.separator)) failed(AttemptFailure.PERMISSION)
        return file
    }
}
