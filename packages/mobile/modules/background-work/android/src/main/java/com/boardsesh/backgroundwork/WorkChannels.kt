package com.boardsesh.backgroundwork

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import androidx.annotation.RequiresApi

/**
 * The two kinds of notification about long-running work, as Android's settings list them: how far it is, and how it
 * ended. Each is made when it is first needed, with a name in the climber's language.
 */
internal object WorkChannels {
    /** The id is from when only posts used it. It stays, so a climber who turned it down keeps it down. */
    const val PROGRESS_ID = "boardsesh_posting"

    /** `DONE_CHANNEL_ID` in `src/index.ts`, which gives it to expo-notifications. */
    private const val DONE_ID = "boardsesh_work_done"

    /**
     * Low importance: it tells how far the work is, it never makes a sound or peeks. Without a name a channel that
     * exists keeps the one it has.
     */
    fun ensureProgress(context: Context, name: String?) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        ensure(context, PROGRESS_ID, name, NotificationManager.IMPORTANCE_LOW)
    }

    /** Default importance: work that is done, or that failed, is worth a sound. */
    fun ensureDone(context: Context, name: String) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        ensure(context, DONE_ID, name, NotificationManager.IMPORTANCE_DEFAULT)
    }

    @RequiresApi(Build.VERSION_CODES.O)
    private fun ensure(context: Context, id: String, name: String?, importance: Int) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        val existing = manager.getNotificationChannel(id)
        if (existing != null && (name == null || existing.name?.toString() == name)) return
        val shownName = name ?: context.applicationInfo.loadLabel(context.packageManager)
        // On a channel that exists this only takes the new name.
        manager.createNotificationChannel(NotificationChannel(id, shownName, importance).apply { setShowBadge(false) })
    }
}
