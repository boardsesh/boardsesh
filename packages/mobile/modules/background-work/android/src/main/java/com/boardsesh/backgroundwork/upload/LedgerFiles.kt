package com.boardsesh.backgroundwork.upload

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

private const val VERSION = 1

/** One file per upload, in the app's folder that no backup takes along (`noBackupFilesDir`). */
internal class LedgerFiles(private val root: File) {
    /** `isWhole` is false when the phone wouldn't open one just now. It stays, and asking again later can find it. */
    class Found(val ledgers: List<PartLedger>, val isWhole: Boolean)

    /** Ledgers this version can't make sense of go. */
    fun load(): Found {
        var isWhole = true
        val ledgers = root.listFiles().orEmpty().mapNotNull { file ->
            try {
                parse(file, file.readText())
            } catch (_: IOException) {
                isWhole = false
                null
            }
        }
        return Found(ledgers, isWhole)
    }

    private fun parse(file: File, saved: String): PartLedger? {
        val ledger = try {
            read(JSONObject(saved))
        } catch (_: JSONException) {
            null
        } catch (_: RuntimeException) {
            // A word or a number that makes no sense here. Thrown on, it would end every job that reads this file.
            null
        }
        if (ledger != null && file == fileOf(ledger.postId)) return ledger
        file.delete()
        return null
    }

    /** All of it or none: written next to the old one, which it then replaces. */
    @Throws(IOException::class)
    fun save(ledger: PartLedger) {
        val target = fileOf(ledger.postId) ?: throw IOException("not an id")
        if (!root.isDirectory && !root.mkdirs()) throw IOException("no folder")
        val unfinished = File(root, "${target.name}.new")
        FileOutputStream(unfinished).use { stream ->
            stream.write(write(ledger).toString().toByteArray())
            stream.fd.sync()
        }
        if (!unfinished.renameTo(target)) throw IOException("not written")
    }

    fun remove(postId: String) {
        fileOf(postId)?.delete()
    }

    /** Everything, also what can't be read now. */
    fun removeAll() {
        root.deleteRecursively()
    }

    /** The id becomes a file's name, so it may not lead anywhere else. */
    private fun fileOf(postId: String): File? = if (ID.matches(postId)) File(root, "$postId.json") else null

    private fun write(ledger: PartLedger) = JSONObject().apply {
        put("version", VERSION)
        put("postId", ledger.postId)
        put("owner", ledger.owner)
        put("file", ledger.file)
        put("bytes", ledger.bytes)
        put("partSize", ledger.partSize)
        put("network", ledger.network.word)
        put("expiresAt", ledger.expiresAt)
        put("retryAfter", JSONArray(ledger.retryAfter))
        put("title", ledger.words.title)
        put("subtitle", ledger.words.subtitle)
        put("channel", ledger.words.channel)
        put("tapUrl", ledger.words.tapUrl)
        put("failedTries", ledger.failedTries)
        put("notBefore", ledger.notBefore)
        putOpt("trouble", ledger.trouble?.word)
        put("parts", JSONArray(ledger.parts.map(::write)))
    }

    private fun write(part: LedgerPart) = JSONObject().apply {
        put("number", part.number)
        put("state", part.state.word)
        putOpt("url", part.url)
        putOpt("tag", part.tag)
        put("tries", part.tries)
        putOpt("lastTrouble", part.lastTrouble)
    }

    private fun read(saved: JSONObject): PartLedger? {
        if (saved.getInt("version") != VERSION) return null
        val pauses = saved.getJSONArray("retryAfter")
        val parts = saved.getJSONArray("parts")
        return PartLedger(
            postId = saved.getString("postId"),
            owner = saved.getString("owner"),
            file = saved.getString("file"),
            bytes = saved.getLong("bytes"),
            partSize = saved.getLong("partSize"),
            network = UploadNetwork.of(saved.getString("network")),
            expiresAt = saved.getLong("expiresAt"),
            retryAfter = (0 until pauses.length()).map(pauses::getLong),
            words = UploadWords(
                saved.getString("title"), saved.getString("subtitle"), saved.getString("channel"), saved.getString("tapUrl"),
            ),
            failedTries = saved.getInt("failedTries"),
            notBefore = saved.getLong("notBefore"),
            trouble = saved.text("trouble")?.let { word -> UploadTrouble.entries.first { it.word == word } },
            parts = (0 until parts.length()).map { readPart(parts.getJSONObject(it)) },
        )
        // What was being sent ended with the process that sent it.
        .forgetTasks()
    }

    private fun readPart(saved: JSONObject) = LedgerPart(
        number = saved.getInt("number"),
        state = PartState.entries.first { it.word == saved.getString("state") },
        url = saved.text("url"),
        tag = saved.text("tag"),
        tries = saved.getInt("tries"),
        lastTrouble = saved.text("lastTrouble"),
    )

    private fun JSONObject.text(name: String): String? = if (has(name)) getString(name) else null

    private companion object {
        val ID = Regex("[0-9A-Za-z-]{1,64}")
    }
}
