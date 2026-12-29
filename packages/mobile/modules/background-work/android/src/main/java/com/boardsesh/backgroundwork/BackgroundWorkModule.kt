package com.boardsesh.backgroundwork

import android.content.Context
import com.facebook.react.bridge.ReactContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

private const val EXPIRING_EVENT = "onExpiring"
private const val EXPIRED_EVENT = "onExpired"
private const val ACTION_EVENT = "onAction"
private const val KEEPERS_EVENT = "onKeepersChange"

/** The card as JavaScript sends it, always whole (`NativeCard` in `src/index.ts`). */
internal class CardRecord : Record {
    @Field val title: String = ""
    @Field val subtitle: String = ""
    @Field val tapUrl: String? = null
    /** "pause" or "stop". */
    @Field val action: String? = null
    @Field val actionLabel: String? = null
    /** What the work needs, "transfer", "media" and "data": which of the job and the service run (`Keeper`). */
    @Field val needs: List<String> = emptyList()
    /** What the settings call this kind of notification. Read by `begin` only. */
    @Field val channel: String? = null
    /** The bytes the work sends, below 0 while nobody knows. */
    @Field val totalBytes: Double = -1.0
    /** The bytes sent so far. Below 0 says nothing new about the bytes. */
    @Field val sentBytes: Double = -1.0

    fun card(): WorkCard {
        val kind = ActionKind.of(action)
        val label = actionLabel
        return WorkCard(title, subtitle, tapUrl, if (kind != null && label != null) WorkAction(kind, label) else null)
    }

    fun workNeeds(): Set<WorkNeed> = WorkNeed.of(needs)
}

/**
 * Keeps the app running in the background for work the climber started. Work that transfers runs under Android 14's
 * user-initiated data transfer job (`WorkJobService`), and work on the phone itself under a foreground service, on
 * every Android version (`WorkForegroundService`). With both kinds at work both run, under one notification with the
 * title, the line and a progress bar. The ledger holds the rule for that and for handing over.
 *
 * The same API as on iOS. `begin` answers the task's number once the system started the job or the service, and 0 when
 * it refused both or did not start one within five seconds. The events carry the number, so JS can tell an old task
 * from the current one. The GPU is never asked for: Android has no such resource for either.
 */
class BackgroundWorkModule : Module() {
    private val context: Context
        get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

    override fun definition() = ModuleDefinition {
        Name("BoardseshBackgroundWork")

        Events(EXPIRING_EVENT, EXPIRED_EVENT, ACTION_EVENT, KEEPERS_EVENT)

        OnCreate {
            WorkHub.attach(this@BackgroundWorkModule)
            appContext.reactContext?.applicationContext?.let(WorkHub::cancelLeftovers)
        }

        Function("isAvailable") { WorkHub.isAvailable(context) }

        // For work on the phone itself. iOS has one task for both kinds and no such function.
        Function("isLocalAvailable") { WorkHub.isLocalAvailable(context) }

        Function("canUseGpu") { false }

        Function("isRunning") { WorkHub.isRunning }

        // Which of the two run for the task, by the kind of work each is for. iOS has one for both and no such function.
        Function("keepers") {
            val (held, asked) = WorkHub.keepers
            mapOf("running" to held.map { it.mode }, "starting" to asked.map { it.mode })
        }

        // The climber asked again for work whose job or service was refused or lost.
        Function("retry") { WorkHub.retry(context) }

        OnActivityEntersForeground {
            appContext.reactContext?.applicationContext?.let(WorkHub::onFront)
        }

        // From the climber's tap, with the app on screen: the system starts either only then.
        AsyncFunction("begin") { request: CardRecord, promise: Promise ->
            WorkHub.begin(context, request.card(), request.workNeeds(), request.channel, request.totalBytes.toLong(), promise)
        }

        Function("update") { fraction: Double, change: CardRecord ->
            WorkHub.update(
                context,
                fraction,
                change.card(),
                change.workNeeds(),
                change.totalBytes.toLong(),
                change.sentBytes.toLong(),
            )
        }

        // Android has no word for how it went. The argument is there for the API iOS has.
        Function("end") { _: Boolean -> WorkHub.end(context) }

        // JavaScript has saved what it needed after `onExpiring`.
        Function("flushed") { id: Int -> WorkHub.flushed(context, id) }

        // For notices about work that ended, on every Android that has channels: they need no job.
        Function("ensureDoneChannel") { name: String -> WorkChannels.ensureDone(context, name) }

        // A reload of the JS bundle: its work is over, and the next bundle begins again from a tap.
        OnDestroy {
            appContext.reactContext?.applicationContext?.let(WorkHub::end)
            WorkHub.detach(this@BackgroundWorkModule)
        }
    }

    internal fun reactContext(): ReactContext? = appContext.reactContext as? ReactContext

    internal fun tellExpiring(id: Int, reason: StopReason) {
        sendEvent(EXPIRING_EVENT, mapOf("id" to id, "reason" to reason.word))
    }

    internal fun tellExpired(id: Int, reason: StopReason) {
        sendEvent(EXPIRED_EVENT, mapOf("id" to id, "reason" to reason.word))
    }

    /** Only that it changed: JavaScript reads `keepers`, so a late event never brings back an old answer. */
    internal fun tellKeepers() {
        sendEvent(KEEPERS_EVENT, emptyMap<String, Any>())
    }

    internal fun tellAction(id: Int, kind: ActionKind) {
        sendEvent(ACTION_EVENT, mapOf("id" to id, "action" to kind.word))
    }
}
