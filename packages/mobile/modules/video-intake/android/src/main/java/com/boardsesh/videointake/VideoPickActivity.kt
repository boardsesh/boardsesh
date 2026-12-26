package com.boardsesh.videointake

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia

/**
 * Receives the answer of the phone's picker. The app's own activity can't do that reliably: when Android ends
 * the app behind the picker, the answer comes back before React runs, and is dropped. Expo's activity results
 * don't change that, as they are only saved when the activity is destroyed in an orderly way. This activity
 * keeps its own state, so Android brings it back and gives it the answer.
 */
class VideoPickActivity : ComponentActivity() {
    companion object {
        private const val PICK = "pick"
        private const val OWNER = "owner"
        private const val LIMIT = "limit"

        internal fun intent(context: Context, pick: String, owner: String, limit: Int): Intent =
            Intent(context, VideoPickActivity::class.java)
                .putExtra(PICK, pick)
                .putExtra(OWNER, owner)
                .putExtra(LIMIT, limit)
    }

    private val pick get() = intent.getStringExtra(PICK).orEmpty()
    private val owner get() = intent.getStringExtra(OWNER).orEmpty()
    private var hasAnswered = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val limit = intent.getIntExtra(LIMIT, 1).coerceAtLeast(1)
        VideoPickDesk.screenIsThere(true)
        // Registered every time, in the same order: that is how an activity made again gets its answer.
        val picker = register(limit)
        if (savedInstanceState != null) return
        if (!VideoPickDesk.screenOpened(pick)) {
            answer(PickAnswer.Dismissed)
            return
        }
        try {
            picker.launch(
                PickVisualMediaRequest.Builder()
                    .setMediaType(PickVisualMedia.VideoOnly)
                    .setOrderedSelection(true)
                    .build(),
            )
        } catch (_: RuntimeException) {
            // No app can show videos, or this one refuses the request.
            answer(PickAnswer.Unavailable)
        }
    }

    override fun onDestroy() {
        if (!hasAnswered) {
            // Finishing without an answer: the task was cleared, for instance from the launcher.
            if (isFinishing) answer(PickAnswer.Dismissed) else VideoPickDesk.screenIsThere(false)
        }
        super.onDestroy()
    }

    /** The picker for several takes at least 2, and never more than the phone allows. */
    private fun register(limit: Int): ActivityResultLauncher<PickVisualMediaRequest> =
        if (limit == 1) {
            registerForActivityResult(PickVisualMedia()) { chosen(listOfNotNull(it)) }
        } else {
            // On an older phone the system's file browser stands in, which knows no limit.
            registerForActivityResult(PickMultipleVisualMedia(limit)) { chosen(it.take(limit)) }
        }

    private fun chosen(uris: List<Uri>) {
        answer(if (uris.isEmpty()) PickAnswer.Dismissed else PickAnswer.Chosen(uris.distinct()))
    }

    private fun answer(answer: PickAnswer) {
        if (hasAnswered) return
        hasAnswered = true
        VideoPickDesk.answered(applicationContext, pick, owner, answer)
        finish()
    }
}
