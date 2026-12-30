package com.boardsesh.backgroundwork.upload

import android.content.Context
import android.net.Uri
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File
import java.io.IOException

private const val UPLOAD_EVENT = "onUpload"

internal class UploadPartRecord : Record {
    @Field val number: Int = 0
    @Field val url: String = ""
    @Field val isLost: Boolean = false
}

/** `UploadRequest` in `src/part-upload.ts`. */
internal class UploadRequestRecord : Record {
    @Field val postId: String = ""
    @Field val owner: String = ""
    @Field val file: String = ""
    @Field val bytes: Double = 0.0
    @Field val partSize: Double = 0.0
    @Field val parts: List<UploadPartRecord> = emptyList()
    @Field val network: String = ""
    @Field val expiresAt: Double = 0.0
    @Field val retryAfter: List<Double> = emptyList()
    @Field val title: String = ""
    @Field val subtitle: String = ""
    @Field val channel: String = ""
    @Field val tapUrl: String = ""

    /** Null for anything that isn't a file of the app and links over https. */
    fun handover(filesDir: File): UploadHandover? {
        val path = relativePath(filesDir, File(Uri.parse(file).path ?: return null)) ?: return null
        if (bytes < 1 || partSize < 1 || parts.any { !it.url.startsWith("https://") }) return null
        return UploadHandover(
            postId, owner, path, bytes.toLong(), partSize.toLong(),
            parts.map { HandedPart(it.number, it.url, it.isLost) }, UploadNetwork.of(network), expiresAt.toLong(),
            retryAfter.map { it.toLong() }, UploadWords(title, subtitle, channel, tapUrl),
        )
    }
}

/** The path inside the app's files folder, or null for a file outside it. */
internal fun relativePath(filesDir: File, file: File): String? {
    val home = filesDir.canonicalFile
    val target = file.canonicalFile
    return if (target != home && target.startsWith(home)) target.relativeTo(home).path else null
}

/** Without the reason: a path has the account in it. */
internal class UploadNotTaken : CodedException("The upload was not taken")

/** Sends the parts of a video without JavaScript (`src/part-upload.ts`). */
class PartUploadModule : Module() {
    private val context: Context
        get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

    private val uploads: PartUploads
        get() = PartUploader.of(context).uploads

    private val tell: (String) -> Unit = { postId -> sendEvent(UPLOAD_EVENT, mapOf("postId" to postId)) }

    override fun definition() = ModuleDefinition {
        Name("BoardseshPartUpload")

        Events(UPLOAD_EVENT)

        OnCreate {
            appContext.reactContext?.applicationContext?.let { PartUploader.of(it).tell = tell }
        }

        OnActivityEntersForeground { PartUploader.of(context).climberIsBack() }

        AsyncFunction("handOver") { request: UploadRequestRecord ->
            try {
                uploads.handOver(request.handover(context.filesDir) ?: throw UploadNotTaken())
            } catch (_: IOException) {
                throw UploadNotTaken()
            }
        }

        Function("read") { postId: String, owner: String ->
            uploads.read(postId, owner)?.let { found ->
                mapOf(
                    "landed" to found.ledger.landed,
                    "inTheAir" to found.inTheAir.toDouble(),
                    "network" to found.ledger.network.word,
                    "failedTries" to found.ledger.failedTries,
                    "trouble" to found.ledger.trouble?.word,
                    "goesOnAlone" to found.goesOnAlone,
                )
            }
        }

        Function("posts") { uploads.postIds }

        Function("cancel") { postId: String -> uploads.cancel(postId) }

        Function("clear") { keepOwner: String? -> uploads.clear(keepOwner) }

        OnDestroy {
            appContext.reactContext?.applicationContext?.let(PartUploader::of)?.let { if (it.tell === tell) it.tell = null }
        }
    }
}
