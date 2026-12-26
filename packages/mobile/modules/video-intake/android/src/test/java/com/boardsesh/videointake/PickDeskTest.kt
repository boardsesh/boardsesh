package com.boardsesh.videointake

import android.app.Activity
import android.content.Context
import android.net.Uri
import java.util.concurrent.Executors
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30])
class PickDeskTest {
    private val videos = listOf(Uri.parse("content://phone/1"), Uri.parse("content://phone/2"))
    private val answers = mutableListOf<PickAnswer>()
    private val pool = Executors.newCachedThreadPool()
    private lateinit var activity: Activity
    private lateinit var context: Context
    private lateinit var desk: PickDesk

    @Before
    fun open() {
        activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        context = activity.applicationContext
        desk = PickDesk()
    }

    @After
    fun stop() {
        pool.shutdownNow()
    }

    private fun ask(owner: String = "me") = desk.ask(activity, owner, 5, answers::add)

    /** What [VideoPickActivity] does when it opens. */
    private fun PickDesk.show(pick: String) {
        screenIsThere(true)
        assertTrue(screenOpened(pick))
    }

    private fun picksOver(desk: PickDesk): OpenPicks {
        val files = IntakeFiles(context.cacheDir) { Long.MAX_VALUE }
        return OpenPicks(IntakeLoads(files, pool, { null }, { false }, { 0 }) { _, _, _, _ -> }, desk)
    }

    @Test
    fun theAnswerGoesToWhoeverAskedAndIsNotPending() {
        val asked = ask()!!
        assertNotNull(shadowOf(activity).nextStartedActivity)
        desk.show(asked.pick)
        desk.answered(context, asked.pick, "me", PickAnswer.Chosen(videos))
        assertEquals(listOf<PickAnswer>(PickAnswer.Chosen(videos)), answers)
        assertEquals(emptyList<Uri>(), desk.takePending(context, "me"))
    }

    @Test
    fun aSecondPickIsBusyAndLeavesTheFirstAlone() {
        val asked = ask()!!
        desk.show(asked.pick)
        assertNull(ask())
        assertEquals(listOf<PickAnswer>(PickAnswer.Busy), answers)
        desk.answered(context, asked.pick, "me", PickAnswer.Dismissed)
        assertEquals(listOf(PickAnswer.Busy, PickAnswer.Dismissed), answers)
        assertNotNull(ask())
    }

    @Test
    fun aReloadWhileThePickerIsOpenKeepsThePickForItsOwner() {
        val asked = ask()!!
        desk.show(asked.pick)
        desk.forget(asked)
        desk.answered(context, asked.pick, "me", PickAnswer.Chosen(videos))
        assertEquals(emptyList<PickAnswer>(), answers)
        assertEquals(emptyList<Uri>(), desk.takePending(context, "someone else"))
        assertEquals(videos, desk.takePending(context, "me"))
        assertEquals(emptyList<Uri>(), desk.takePending(context, "me"))
    }

    @Test
    fun aPickOutlivesTheApp() {
        // The desk that asked is gone with the app. Another one gets the answer, and a third is asked for it.
        PickDesk().answered(context, "from the last run", "me", PickAnswer.Chosen(videos))
        assertEquals(emptyList<Uri>(), PickDesk().takePending(context, "someone else"))
        assertEquals(videos, PickDesk().takePending(context, "me"))
        assertEquals(emptyList<Uri>(), PickDesk().takePending(context, "me"))
    }

    @Test
    fun aDismissalWithNobodyWaitingLeavesNothing() {
        desk.answered(context, "from the last run", "me", PickAnswer.Dismissed)
        assertEquals(emptyList<Uri>(), desk.takePending(context, "me"))
    }

    @Test
    fun aPickerThatIsGoneWithoutAWordDoesNotBlockTheNext() {
        val asked = ask()!!
        desk.show(asked.pick)
        desk.screenIsThere(false)
        desk.settleAbandoned()
        assertEquals(listOf<PickAnswer>(PickAnswer.Dismissed), answers)
        assertNotNull(ask())
    }

    @Test
    fun aPickThatReachesAClosedAppWaitsForItsOwner() {
        val gone = picksOver(desk)
        gone.close(context)
        assertNull(gone.open(context, "me", videos))
        assertEquals(emptyList<Uri>(), desk.takePending(context, "someone else"))
        // As the reloaded app gets it.
        val found = desk.takePending(context, "me")
        assertEquals(videos, found)
        val pick = picksOver(desk).open(context, "me", found)!!
        assertEquals(listOf(mapOf("index" to 0), mapOf("index" to 1)), pick["items"])
    }
}
