package com.boardsesh.videointake

import android.app.Activity
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

private const val READ = Intent.FLAG_GRANT_READ_URI_PERMISSION
private val NEW = LinkAnswer.Linked(isNew = true)
private val FOLDER = Uri.parse("content://com.android.externalstorage.documents/tree/primary%3AClimbing")
private val KNOWN = LinkAnswer.Linked(isNew = false)

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30], shadows = [GrantingResolver::class])
class LinkDeskTest {
    private val context: Context = RuntimeEnvironment.getApplication()
    private val resolver: ContentResolver = context.contentResolver
    private var desk = PickDesk()
    private var links = LinkDesk(desk)

    @Before
    @After
    fun offerEverything() = GrantingResolver.withoutOffer.clear()

    private fun video(id: Int, from: String = "com.android.providers.media.photopicker") =
        Uri.parse("content://media/picker/0/$from/media/$id")

    private fun videos(ids: Iterable<Int>) = ids.map { video(it) }

    private fun pick(uris: List<Uri>) = desk.answered(context, "a pick", "me", PickAnswer.Chosen(uris))

    /** What the phone still lets the app read. */
    private fun readable() = resolver.persistedUriPermissions.map { it.uri }.toSet()

    private fun held(holder: String = "me") = links.held(context, holder).map(Uri::parse)

    private fun restart() {
        desk = PickDesk()
        links = LinkDesk(desk)
    }

    @Test
    fun aLinkOutlivesTheEndOfItsPick() {
        val (linked, passing) = videos(1..2)
        desk.answered(context, "a pick", "me", PickAnswer.Dismissed)
        pick(listOf(linked, passing))
        desk.takePending(context, "me")
        assertEquals(listOf(NEW), links.link(context, "me", listOf(linked)))
        desk.release(context, listOf(linked, passing))
        assertEquals(setOf(linked), readable())
    }

    @Test
    fun aLinkOutlivesARestart() {
        val (linked, passing) = videos(1..2)
        // The app ends before the pick is over, so the next start gives back all that the pick held.
        val job = OpenPicksForTest(desk, context).open(listOf(linked, passing))
        links.link(context, "me", desk.openPick(job)!!)
        links.forget(context, "me", listOf(passing.toString()))
        repeat(2) {
            restart()
            desk.takePending(context, "me")
            assertEquals(setOf(linked), readable())
            assertEquals(listOf(linked), held())
        }
    }

    @Test
    fun aListThatCannotBeReadTakesNothingAway() {
        val linked = video(1)
        val job = OpenPicksForTest(desk, context).open(listOf(linked))
        links.link(context, "me", desk.openPick(job)!!)
        File(context.noBackupFilesDir, "video-links").writeText("video-links 2\n")
        restart()
        desk.takePending(context, "me")
        assertEquals(setOf(linked), readable())
        val failure = assertThrows(LibraryException::class.java) { links.held(context, "me") }
        assertTrue(failure.failure in setOf(LibraryFailure.UNAVAILABLE, LibraryFailure.FULL))
    }

    @Test
    fun theLastHolderGivesThePermissionBack() {
        val shared = video(1)
        links.link(context, "one", listOf(shared))
        assertEquals(listOf(NEW), links.link(context, "two", listOf(shared)))
        assertEquals(listOf(KNOWN), links.link(context, "two", listOf(shared)))
        links.forget(context, "one", listOf(shared.toString()))
        assertEquals(emptyList<Uri>(), held("one"))
        assertEquals(listOf(shared), held("two"))
        assertEquals(setOf(shared), readable())
        links.forget(context, "two", listOf(shared.toString(), "content://never/linked"))
        assertEquals(emptySet<Uri>(), readable())
    }

    @Test
    fun aVideoThatAPickStillHoldsStaysReadable() {
        val both = video(1)
        val picks = OpenPicksForTest(desk, context)
        val job = picks.open(listOf(both))
        links.link(context, "me", listOf(both))
        links.forget(context, "me", listOf(both.toString()))
        assertEquals(setOf(both), readable())
        picks.release(job)
        assertEquals(emptySet<Uri>(), readable())
        assertNull(desk.openPick(job))
    }

    @Test
    fun saysWhyAVideoCannotBeLinked() {
        val inCloud = video(1, "com.google.android.apps.photos.cloudpicker")
        val withoutOffer = video(2)
        GrantingResolver.withoutOffer += withoutOffer.toString()
        val fromElsewhere = Uri.parse("content://some.app/video/1")
        val broken = Uri.parse("content://media/picker/0/com.android.providers.media.photopicker/media/1\nlink a b")
        val answers = links.link(context, "me", listOf(inCloud, withoutOffer, video(3), fromElsewhere, broken))
        val reasons = answers.map { (it as? LinkAnswer.Refused)?.reason }
        assertEquals(listOf("cloud", "unsupported", null, "unsupported", "unsupported"), reasons)
        assertEquals(listOf(video(3)), held())
    }

    @Test
    fun staysBelowWhatAndroidKeeps() {
        // The folder of the climber's personal storage.
        resolver.takePersistableUriPermission(Uri.parse("content://a.provider/tree/1"), READ)
        assertEquals(mapOf("used" to 1, "most" to 480), links.room(context))
        links.link(context, "me", videos(1..478))
        val job = OpenPicksForTest(desk, context).open(videos(478..490))
        // What only the open pick holds goes again.
        assertEquals(mapOf("used" to 479, "most" to 480), links.room(context))
        val answers = links.link(context, "me", desk.openPick(job)!!)
        assertEquals(listOf(KNOWN, NEW) + List(11) { LinkAnswer.Refused("room") }, answers)
        assertEquals(mapOf("used" to 480, "most" to 480), links.room(context))
        links.forget(context, "me", listOf(video(1).toString()))
        assertEquals(listOf(NEW), links.link(context, "someone else", listOf(video(490))))
        assertEquals(480, links.room(context)["used"])
    }

    @Test
    @Config(sdk = [29])
    fun olderPhonesKeepFewer() {
        assertEquals(96, links.room(context)["most"])
        val answers = links.link(context, "me", videos(1..97))
        assertEquals(LinkAnswer.Refused("room"), answers.last())
        assertEquals(96, answers.count { it == NEW })
    }

    @Test
    fun aPickNeverPushesOutALink() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        links.link(context, "me", videos(1..480))
        assertEquals(5, PickDesk().fitting(context, 5))
        desk.ask(activity, "me", desk.fitting(context, 50)) {}
        assertEquals(32, shadowOf(activity).nextStartedActivity.getIntExtra("limit", 0))
        pick(videos(1_001..1_050))
        assertEquals(512, readable().size)
        assertTrue(readable().containsAll(videos(1..480)))

        val full = PickDesk()
        val answers = mutableListOf<PickAnswer>()
        // Two addresses that no clean-up takes back.
        resolver.takePersistableUriPermission(FOLDER, READ)
        LinkDesk(full).link(context, "me", videos(481..512))
        repeat(32) { resolver.takePersistableUriPermission(Uri.parse("content://a.provider/$it"), READ) }
        assertEquals(0, full.fitting(context, 50).coerceAtLeast(0))
        assertNull(full.ask(activity, "me", full.fitting(context, 50), answers::add))
        assertEquals(listOf<PickAnswer>(PickAnswer.Unavailable), answers)
        assertNull(shadowOf(activity).nextStartedActivity)
    }

    @Test
    fun theFirstLookGivesBackWhatNobodyKnowsOf() {
        val linked = video(1)
        links.link(context, "me", listOf(linked))
        val picked = video(2)
        pick(listOf(picked))
        val forgotten = listOf(video(3), video(4, "com.google.android.apps.photos.cloudpicker"))
        val foreign = Uri.parse("content://a.provider/document/1")
        (forgotten + foreign + FOLDER).forEach { resolver.takePersistableUriPermission(it, READ) }
        val written = Uri.parse("content://com.android.externalstorage.documents/document/primary%3Aa.mp4")
        resolver.takePersistableUriPermission(written, READ or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)

        links.room(context)
        assertTrue("only at the start", readable().containsAll(forgotten))
        restart()
        links.room(context)
        assertEquals(setOf(linked, picked, foreign, FOLDER, written), readable())
        // One that begins now is known before its permission is there.
        val job = OpenPicksForTest(desk, context).open(listOf(video(5)))
        links.room(context)
        assertTrue(video(5) in readable())
        assertEquals(listOf(video(5)), desk.openPick(job))
    }

    @Test
    fun nothingIsForgottenWhileAListCannotBeRead() {
        links.link(context, "me", listOf(video(1)))
        resolver.takePersistableUriPermission(video(2), READ)
        val list = File(context.noBackupFilesDir, "video-links")
        val whole = list.readText()
        val picks = File(context.noBackupFilesDir, "video-intake")
        for ((linksText, picksText) in listOf(
            "video-links 2\n" to null, "" to null, whole + "link a\n" to null,
            whole to "video-intake 2\n", whole to "video-intake 1\nsomething else\n", whole to "",
        )) {
            list.writeText(linksText)
            if (picksText == null) picks.delete() else picks.writeText(picksText)
            restart()
            desk.takePending(context, "me")
            assertEquals("$linksText$picksText", setOf(video(1), video(2)), readable())
        }
        list.writeText(whole)
        restart()
        desk.takePending(context, "me")
        assertEquals(setOf(video(1)), readable())
    }

    @Test
    fun aBadLineCostsNoOther() {
        links.link(context, "me", listOf(video(1)))
        val list = File(context.noBackupFilesDir, "video-links")
        list.appendText("link a\nother a b\n")
        restart()
        assertEquals(listOf(video(1)), held())
        links.link(context, "me", listOf(video(2)))
        assertEquals(videos(1..2), held())
        assertEquals("it may be a link", listOf("link a", "other a b"), list.readLines().takeLast(2))
    }

    @Test
    fun nothingIsGivenBackWhileALineMayBeItsLink() {
        val (mine, other) = videos(1..2)
        links.link(context, "me", listOf(mine))
        val list = File(context.noBackupFilesDir, "video-links")
        list.appendText("newer someone $other\n")
        pick(listOf(other))
        desk.takePending(context, "me")
        desk.release(context, listOf(other))
        links.forget(context, "me", listOf(mine.toString()))
        assertEquals(setOf(mine, other), readable())
        list.writeText("video-links 1\nlink someone $other\n")
        restart()
        assertEquals(emptyList<Uri>(), held())
        assertEquals("the next good look takes what is left", setOf(other), readable())
    }

    @Test
    fun aVideoOfTheAppTakesNoRoomAndIsNeverGivenBack() {
        val own = Uri.parse("content://media/external_primary/video/media/7")
        links.remember(context, "me", own)
        assertEquals(listOf(own), held())
        assertEquals(0, links.room(context)["used"])
        links.forget(context, "me", listOf(own.toString()))
        assertEquals(emptyList<Uri>(), held())
        assertTrue(shadowOf(resolver).deleteStatements.isEmpty())
    }

    @Test
    fun aReloadClosesOnlyThePicksOfTheOneThatGoes() {
        val old = OpenPicksForTest(desk, context)
        val new = OpenPicksForTest(desk, context)
        val oldJob = old.open(listOf(video(1)))
        val newJob = new.open(listOf(video(2)))
        old.close()
        assertNull(desk.openPick(oldJob))
        assertEquals(listOf(video(2)), desk.openPick(newJob))
        assertEquals(setOf(video(2)), readable())
    }

    @Test
    fun theListNamesNoHolder() {
        links.link(context, "someone", listOf(video(1)))
        val list = File(context.noBackupFilesDir, "video-links")
        assertFalse(list.readText().contains("someone"))
        val record = LinkRecord().adding("a", listOf("x", "y")).adding("b", listOf("y"))
        assertEquals(record, LinkRecord.decode(record.encode()))
        for (broken in listOf("", "video-links 2\n")) assertNull(LinkRecord.decode(broken))
    }
}

/** A pick as JS has it: held from its answer to its release. */
private class OpenPicksForTest(private val desk: PickDesk, private val context: Context) {
    private val loads = IntakeLoads(
        IntakeFiles(context.cacheDir) { Long.MAX_VALUE }, { it.run() }, { null }, { false }, { 0 },
    ) { _, _, _, _ -> }
    private val picks = OpenPicks(loads, desk)

    fun open(uris: List<Uri>): String {
        desk.answered(context, "a pick", "me", PickAnswer.Chosen(uris))
        val taken = desk.takePending(context, "me")
        return picks.open(context, "me", taken)!!["job"] as String
    }

    fun release(job: String) = picks.release(context, job)

    /** What a reload of JS does to the one that goes. */
    fun close() = picks.close(context)
}
