package com.boardsesh.instagramshare

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.PersistableBundle
import android.provider.MediaStore
import androidx.core.content.FileProvider
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.UUID

private const val INSTAGRAM = "com.instagram.android"
private const val STORY = "com.instagram.share.ADD_TO_STORY"
private const val REEL = "com.instagram.share.ADD_TO_REEL"

class InstagramShareModule : Module() {
    private val context: Context
        get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

    override fun definition() = ModuleDefinition {
        Name("BoardseshInstagramShare")

        AsyncFunction("isAvailable") { action: String ->
            val intent = when (action) {
                "story" -> Intent(STORY).setType("image/png")
                "reel" -> Intent(REEL).setType("video/*")
                else -> null
            }
            intent?.setPackage(INSTAGRAM)?.resolveActivity(context.packageManager) != null
        }

        AsyncFunction("save") { imageUri: String ->
            saveToPhotos(localFile(imageUri, 10L * 1024 * 1024))
        }

        AsyncFunction("open") { appId: String, imageUri: String, sticker: Boolean, videoUri: String? ->
            openInstagram(appId, imageUri, sticker, videoUri)
        }

        AsyncFunction("openReelWithCaption") { appId: String, imageUri: String, videoUri: String, caption: String ->
            openInstagram(appId, imageUri, true, videoUri, caption)
        }
    }

    private fun openInstagram(
        appId: String, imageUri: String, sticker: Boolean, videoUri: String?, caption: String? = null
    ) {
        val image = contentUri(localFile(imageUri, 10L * 1024 * 1024))
        val video = videoUri?.let { contentUri(localFile(it, 50L * 1024 * 1024)) }
        val intent = if (video != null) {
            require(sticker) { "Reels require a sticker" }
            Intent(REEL).apply {
                setDataAndType(video, "video/*")
                putExtra(Intent.EXTRA_STREAM, video)
                putExtra("source_application", context.packageName)
                putExtra("com.instagram.platform.extra.APPLICATION_ID", appId)
            }
        } else {
            Intent(STORY).apply {
                putExtra("source_application", appId)
                if (sticker) {
                    type = "image/png"
                    putExtra("top_background_color", "#302451")
                    putExtra("bottom_background_color", "#181225")
                } else {
                    setDataAndType(image, "image/png")
                }
            }
        }

        if (sticker) intent.putExtra("interactive_asset_uri", image)
        intent.setPackage(INSTAGRAM)
        // EXTRA_STREAM and interactive_asset_uri alone do not propagate read
        // grants. ClipData covers both layers for the receiving activity's
        // lifetime without leaving persistent permissions behind.
        intent.clipData = ClipData.newRawUri(null, video ?: image).apply {
            if (video != null) addItem(ClipData.Item(image))
        }
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        check(intent.resolveActivity(context.packageManager) != null) { "Instagram editor unavailable" }
        val activity = appContext.throwingActivity
        // Leave the intent's ClipData exclusively for read grants. Copy the
        // caption for manual paste only after validating the assets and editor.
        if (video != null && caption != null) {
            val clip = ClipData.newPlainText(null, caption)
            clip.description.extras = PersistableBundle().apply {
                putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
            }
            checkNotNull(activity.getSystemService(ClipboardManager::class.java)).setPrimaryClip(clip)
        }
        activity.startActivity(intent)
    }

    private fun localFile(rawUri: String, maxBytes: Long): File {
        val uri = Uri.parse(rawUri)
        require(uri.scheme == "file") { "Expected a local file" }
        val file = File(requireNotNull(uri.path)).canonicalFile
        require(file.startsWith(context.cacheDir.canonicalFile) && file.isFile && file.length() in 1..maxBytes) {
            "Invalid local artwork or video"
        }
        return file
    }

    // Reuse expo-sharing's non-exported FileProvider, including on the dev package.
    private fun contentUri(file: File): Uri =
        FileProvider.getUriForFile(context, context.packageName + ".SharingFileProvider", file)

    @Suppress("DEPRECATION")
    private fun saveToPhotos(image: File) {
        val name = "Boardsesh-${UUID.randomUUID()}.png"
        val resolver = context.contentResolver
        val metadata = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, name)
            put(MediaStore.Images.Media.MIME_TYPE, "image/png")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Boardsesh")
                put(MediaStore.Images.Media.IS_PENDING, 1)
            } else {
                val pictures = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
                val directory = File(pictures, "Boardsesh")
                check(directory.mkdirs() || directory.isDirectory)
                put(MediaStore.Images.Media.DATA, File(directory, name).absolutePath)
            }
        }
        val saved = checkNotNull(resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, metadata))
        try {
            checkNotNull(resolver.openOutputStream(saved)).use { output ->
                image.inputStream().use { input -> input.copyTo(output) }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val publish = ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }
                check(resolver.update(saved, publish, null, null) == 1)
            }
        } catch (failure: Exception) {
            // Remove only the incomplete row created by this save.
            resolver.delete(saved, null, null)
            throw failure
        }
    }
}
