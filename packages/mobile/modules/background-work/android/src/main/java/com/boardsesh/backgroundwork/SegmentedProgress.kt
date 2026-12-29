package com.boardsesh.backgroundwork

import android.app.Notification
import android.os.Build
import androidx.annotation.RequiresApi

/**
 * Android 16's own look for progress. Never asked to be promoted to the status bar or the lock screen's top: the board
 * session has that place.
 *
 * On its own, so that `WorkNotification`, which Android 14 and 15 load too, names no type that they don't have.
 */
@RequiresApi(Build.VERSION_CODES.BAKLAVA)
internal object SegmentedProgress {
    fun apply(builder: Notification.Builder, units: Int) {
        val style = Notification.ProgressStyle()
            // One segment as long as the whole: without any the style counts to 100.
            .setProgressSegments(listOf(Notification.ProgressStyle.Segment(WorkProgress.TOTAL)))
            .setProgress(units)
        builder.setStyle(style)
    }
}
