package com.boardsesh.backgroundwork

import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import java.lang.ref.WeakReference

/**
 * Keeps JavaScript's timers going with the app in the background, for as long as the job or the service runs.
 *
 * React Native's `JavaTimerManager` stops firing timers once the activity pauses (`onHostPause`), unless a headless
 * JS task is active: its frame callback checks `isPaused && !isRunningTasks`, and `onHeadlessJsTaskStart` sets
 * `isRunningTasks`. The upload queue's retries and waits are timers, so a headless task is held open while either
 * runs. Its JavaScript side (`modules/background-work/src/index.ts`) only waits; their end releases it here.
 */
internal object JsTimers {
    /** Registered with `AppRegistry.registerHeadlessTask` in `src/index.ts`. */
    const val TASK_KEY = "BoardseshBackgroundWork"
    private const val TAG = "BackgroundWork"

    class Held(val context: WeakReference<ReactContext>, val task: Int)

    /** Main thread only: `HeadlessJsTaskContext.startTask` asserts it. Null when JavaScript isn't there. */
    fun hold(context: ReactContext, key: String = TASK_KEY): Held? {
        if (!context.hasActiveReactInstance()) return null
        return try {
            // Jobs and services can start while the app is on screen.
            val config = HeadlessJsTaskConfig(key, Arguments.createMap(), 0, true)
            Held(WeakReference(context), HeadlessJsTaskContext.getInstance(context).startTask(config))
        } catch (error: RuntimeException) {
            Log.w(TAG, "JavaScript's timers are not held: ${error.javaClass.simpleName}")
            null
        }
    }

    fun release(held: Held) {
        val context = held.context.get() ?: return
        // Harmless when JavaScript finished it already: `finishTask` only tells its listeners once.
        HeadlessJsTaskContext.getInstance(context).finishTask(held.task)
    }
}
