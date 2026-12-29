package com.boardsesh.videointake

import android.graphics.Bitmap
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise

/** Only the lines are needed. Leave the upright bitmap with its Expo owner. */
internal object FrameWords {
    fun read(bitmap: Bitmap, promise: Promise) {
        val empty = emptyList<String>()
        try {
            val image = InputImage.fromBitmap(bitmap, 0)
            val reader = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
            try {
                reader.process(image).addOnCompleteListener { result ->
                    try {
                        val lines = if (result.isSuccessful) {
                            result.result.textBlocks.asSequence()
                                .flatMap { it.lines.asSequence() }
                                .take(32)
                                .map { it.text.take(160) }
                                .toList()
                        } else empty
                        promise.resolve(lines)
                    } finally {
                        reader.close()
                    }
                }
            } catch (error: Exception) {
                reader.close()
                throw error
            }
        } catch (_: Exception) {
            promise.resolve(empty)
        }
    }
}
