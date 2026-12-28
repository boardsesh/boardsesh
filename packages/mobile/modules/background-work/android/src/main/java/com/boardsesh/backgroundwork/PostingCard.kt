package com.boardsesh.backgroundwork

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobService
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.annotation.RequiresApi

/**
 * The job's notification: the title and line the app gives, with how far the run is. The system requires one for a
 * user-initiated job and removes it when the job ends. Never a prompt for notifications: with them off the system
 * still runs the job and lists it in the task manager, only the notification isn't shown.
 */
@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
internal object PostingCard {
    /** Low importance: it tells how far the run is, it never makes a sound or peeks. */
    private const val CHANNEL_ID = "boardsesh_posting"
    /** Apart from the board session's 4711 and expo-notifications' own. */
    private const val NOTIFICATION_ID = 9453
    /** Your videos, where the "video is up" notice leads too (`src/notifications/handlers.ts`). */
    private const val YOUR_VIDEOS = "com.boardsesh.app://my-attempts"
    private const val OPEN_REQUEST = 9453

    /**
     * The channel is named for the kind of notification ("Video posts"), in the climber's language, and renamed when
     * that changes. The id stays, so a climber who turned it down in the settings keeps it down.
     */
    fun ensureChannel(context: Context, name: String) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(CHANNEL_ID)?.name?.toString() == name) return
        val channel = NotificationChannel(CHANNEL_ID, name, NotificationManager.IMPORTANCE_LOW).apply {
            setShowBadge(false)
        }
        // On a channel that exists this only takes the new name.
        manager.createNotificationChannel(channel)
    }

    fun show(job: PostingJob, title: String, subtitle: String, units: Int) {
        val notification = build(job.service, title, subtitle, units)
        val policy = JobService.JOB_END_NOTIFICATION_POLICY_REMOVE
        job.service.setNotification(job.params, NOTIFICATION_ID, notification, policy)
    }

    private fun build(context: Context, title: String, subtitle: String, units: Int): Notification =
        Notification.Builder(context, CHANNEL_ID)
            // The board session's mark and accent (modules/live-activity), so both read as Boardsesh.
            .setSmallIcon(R.drawable.ic_background_work_notification)
            .setColor(context.getColor(android.R.color.system_accent1_400))
            .setContentTitle(title)
            .setContentText(subtitle)
            .setProgress(WorkProgress.TOTAL, units, false)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_PROGRESS)
            // The line names how far it is, never a climb.
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(openYourVideos(context))
            .build()

    private fun openYourVideos(context: Context): PendingIntent {
        // This package only: the dev build and the store build answer the same scheme.
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(YOUR_VIDEOS)).setPackage(context.packageName)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getActivity(context, OPEN_REQUEST, intent, flags)
    }
}
