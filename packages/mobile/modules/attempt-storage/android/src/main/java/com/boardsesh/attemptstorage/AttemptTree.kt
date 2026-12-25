package com.boardsesh.attemptstorage

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.util.AtomicFile
import java.io.File

private const val PERMISSIONS = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION

/** One cache per module. A list refreshes the index, so restoring N sidecars
 * makes one child query instead of N queries that each return N documents. */
internal class AttemptTree {
    private var current: Folder? = null

    fun connect(files: AttemptFiles, resolver: ContentResolver, uri: Uri) {
        if (uri.scheme != ContentResolver.SCHEME_CONTENT || !DocumentsContract.isTreeUri(uri)) {
            failed(AttemptFailure.PERMISSION)
        }
        val previous = grant(files)
        resolver.takePersistableUriPermission(uri, PERMISSIONS)
        try {
            val folder = Folder(files.owner, uri, resolver, create = true)
            val access = AtomicFile(files.grant)
            val stream = access.startWrite()
            try {
                stream.write(uri.toString().toByteArray())
                access.finishWrite(stream)
            } catch (failure: Exception) {
                access.failWrite(stream)
                throw failure
            }
            current = folder
        } catch (failure: Exception) {
            if (previous != uri) release(files, resolver, uri)
            throw failure
        }
        if (previous != null && previous != uri) release(files, resolver, previous)
    }

    private fun grant(files: AttemptFiles): Uri? =
        if (files.grant.exists()) Uri.parse(AtomicFile(files.grant).readFully().decodeToString()) else null

    private fun release(files: AttemptFiles, resolver: ContentResolver, uri: Uri) {
        // The OS grant is per app. Two accounts can choose the same provider tree.
        val entries = files.root.listFiles() ?: return
        if (entries.any { it.name.startsWith(".tree-") && it.isFile && it.readText() == uri.toString() }) return
        try {
            resolver.releasePersistableUriPermission(uri, PERMISSIONS)
        } catch (_: SecurityException) {
            // Already revoked by the user.
        }
    }

    fun disconnect(files: AttemptFiles, resolver: ContentResolver) {
        current = null
        val previous = grant(files) ?: return
        AtomicFile(files.grant).delete()
        if (files.grant.exists()) failed(AttemptFailure.PERMISSION)
        release(files, resolver, previous)
    }

    fun access(files: AttemptFiles, resolver: ContentResolver, refresh: Boolean = false): Folder {
        val uri = grant(files) ?: failed(AttemptFailure.PERMISSION)
        if (resolver.persistedUriPermissions.none { it.uri == uri && it.isReadPermission && it.isWritePermission }) {
            failed(AttemptFailure.PERMISSION)
        }
        val found = current
        if (!refresh && found != null && files.owner == found.owner && uri == found.tree) return found
        return Folder(files.owner, uri, resolver, create = false).also { current = it }
    }
}

internal class Folder(
    val owner: String,
    val tree: Uri,
    private val resolver: ContentResolver,
    create: Boolean,
) {
    private val folder: Uri
    private val contents: MutableMap<String, Uri>

    init {
        val root = document(DocumentsContract.getTreeDocumentId(tree))
        val name = "Boardsesh-$owner"
        folder = children(root) { it == name }[name]
            ?: if (create) createDocument(root, Document.MIME_TYPE_DIR, name) else failed(AttemptFailure.PERMISSION)
        contents = children(folder) { AttemptFiles.accepts(it.removePrefix(".partial-")) }
    }

    private fun document(id: String): Uri = DocumentsContract.buildDocumentUriUsingTree(tree, id)

    private fun children(parent: Uri, keep: (String) -> Boolean): MutableMap<String, Uri> {
        val listing = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getDocumentId(parent))
        val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME)
        val result = mutableMapOf<String, Uri>()
        resolver.query(listing, columns, null, null, null)?.use { cursor ->
            if (cursor.extras.getBoolean(DocumentsContract.EXTRA_LOADING)) failed(AttemptFailure.PENDING)
            if (cursor.extras.getString(DocumentsContract.EXTRA_ERROR) != null) failed(AttemptFailure.UNAVAILABLE)
            while (cursor.moveToNext()) {
                val name = cursor.getString(1) ?: continue
                if (!keep(name)) continue
                if (result.put(name, document(cursor.getString(0))) != null) failed(AttemptFailure.TRANSFER)
            }
        } ?: failed(AttemptFailure.UNAVAILABLE)
        return result
    }

    private fun verifyName(uri: Uri, name: String): Uri {
        val columns = arrayOf(Document.COLUMN_DISPLAY_NAME)
        resolver.query(uri, columns, null, null, null)?.use {
            if (!it.moveToFirst() || it.getString(0) != name) failed(AttemptFailure.TRANSFER)
        } ?: failed(AttemptFailure.UNAVAILABLE)
        return uri
    }

    private fun createDocument(parent: Uri, type: String, name: String): Uri {
        val result = DocumentsContract.createDocument(resolver, parent, type, name)
            ?: failed(AttemptFailure.UNAVAILABLE)
        return verifyName(result, name)
    }

    fun list(): List<String> = contents.keys.filter(AttemptFiles::accepts)

    private fun read(uri: Uri, name: String, destination: File? = null): String {
        val limit = if (name.endsWith(".json")) 64L * 1024 else Long.MAX_VALUE
        return resolver.openInputStream(uri)?.use { stream ->
            if (destination == null) return@use AttemptFiles.transfer(stream, limit = limit)
            if (!destination.createNewFile()) failed(AttemptFailure.TRANSFER)
            try {
                destination.outputStream().use { output ->
                    AttemptFiles.transfer(stream, output, limit).also { output.fd.sync() }
                }
            } catch (failure: Exception) {
                destination.delete()
                throw failure
            }
        } ?: failed(AttemptFailure.UNAVAILABLE)
    }

    fun get(name: String, destination: File) {
        if (!AttemptFiles.accepts(name)) failed(AttemptFailure.PERMISSION)
        val uri = contents[name] ?: failed(AttemptFailure.UNAVAILABLE)
        read(verifyName(uri, name), name, destination)
    }

    fun put(name: String, source: File) {
        if (!AttemptFiles.accepts(name)) failed(AttemptFailure.PERMISSION)
        contents[name]?.let {
            if (read(verifyName(it, name), name) != AttemptFiles.checksum(source)) failed(AttemptFailure.TRANSFER)
            return
        }
        // Only a verified, completed file becomes visible. A killed transfer
        // leaves a retryable partial. Decline providers without rename support.
        val temporary = ".partial-$name"
        val mime = if (name.endsWith(".json")) "application/json" else "video/mp4"
        val stage = contents[temporary]?.let { verifyName(it, temporary) }
            ?: createDocument(folder, mime, temporary).also { contents[temporary] = it }
        val digest = resolver.openOutputStream(stage, "wt")?.use { output ->
            source.inputStream().use { AttemptFiles.transfer(it, output) }
        } ?: failed(AttemptFailure.UNAVAILABLE)
        if (read(stage, name) != digest) failed(AttemptFailure.TRANSFER)
        val committed = DocumentsContract.renameDocument(resolver, stage, name)
            ?: failed(AttemptFailure.UNAVAILABLE)
        contents.remove(temporary)
        contents[name] = verifyName(committed, name)
        // A provider may implement rename as a copy to a new document. A readable
        // stage alone is insufficient to let the climber discard the device copy.
        if (read(committed, name) != digest) failed(AttemptFailure.TRANSFER)
    }

    fun remove(name: String) {
        for (target in AttemptFiles.removalTargets(name, contents.keys)) {
            val uri = contents[target] ?: continue
            if (!DocumentsContract.deleteDocument(resolver, verifyName(uri, target))) failed(AttemptFailure.TRANSFER)
            contents.remove(target)
        }
    }
}
