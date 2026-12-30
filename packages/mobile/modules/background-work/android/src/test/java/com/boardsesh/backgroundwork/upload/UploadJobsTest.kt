package com.boardsesh.backgroundwork.upload

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val LONG = UploadJobs.LONGEST_WAIT_MS + 1

class UploadJobsTest {
    private val any = UploadNetwork.ANY
    private val wifi = UploadNetwork.UNMETERED
    private val system = FakeJobs()
    private var jobs = UploadJobs(system)

    private fun start(): Int {
        val id = system.waiting.keys.first()
        system.run(id)
        assertTrue(jobs.started(id, id))
        return id
    }

    private fun stop(id: Int, isByClimber: Boolean = false): Boolean {
        system.running -= id
        return jobs.stopped(id, isByClimber).also { if (it) system.again(id) }
    }

    @Test
    fun `asks for one job per network, and for none once nothing is left`() {
        jobs.plan(any, 0)
        jobs.plan(any, 0)
        jobs.plan(wifi, 0)
        assertEquals(listOf(any, wifi), system.waiting.keys.map { UploadJobs.networkOf(it) })
        assertTrue(system.waiting.values.all { it.isUserInitiated && it.startsIn == 0L })
        assertTrue(jobs.isCovered(any) && jobs.isCovered(wifi))
        val id = start()
        jobs.plan(any, null)
        jobs.plan(wifi, null)
        assertEquals(listOf(id), system.finished)
        assertTrue(system.isEmpty)
        assertFalse(jobs.isCovered(any) || jobs.isCovered(wifi))
    }

    @Test
    fun `off screen it is an ordinary job, and without a job or the app there is none to ask for`() {
        system.isOnScreen = false
        jobs.plan(any, 0)
        assertTrue("nothing lets the app send now", system.isEmpty)
        system.isOnScreen = true
        system.knowsUserInitiated = false
        jobs.plan(any, 0)
        assertFalse(system.waiting.values.single().isUserInitiated)
        assertFalse(jobs.maySend(wifi) && !system.isOnScreen)
    }

    @Test
    fun `the system says no`() {
        system.takesJobs = false
        jobs.plan(any, 0)
        assertFalse(jobs.isCovered(any))
        system.takesJobs = true
        jobs.plan(any, 0)
        assertTrue("the next look asks again", jobs.isCovered(any))
    }

    @Test
    fun `one that the system stopped runs again, and is still the one there is`() {
        jobs.plan(any, 0)
        val id = start()
        system.isOnScreen = false
        assertTrue(jobs.maySend(any))
        assertTrue(stop(id))
        assertTrue(jobs.isCovered(any))
        assertFalse(jobs.maySend(any))
        jobs.plan(any, 0)
        assertEquals(setOf(id), system.waiting.keys)
    }

    @Test
    fun `Stop by the climber leaves nothing until they are back`() {
        jobs.plan(any, 0)
        assertFalse(stop(start(), isByClimber = true))
        assertFalse(jobs.isCovered(any))
        jobs.plan(any, 0)
        assertTrue("also with the app on screen", system.isEmpty)
        jobs.climberIsBack()
        jobs.plan(any, 0)
        assertTrue(jobs.isCovered(any))
        assertEquals(1, system.waiting.size)
    }

    @Test
    fun `a long pause ends an ordinary job, and a fresh one starts when it is over`() {
        system.knowsUserInitiated = false
        jobs.plan(any, 0)
        val first = start()
        system.isOnScreen = false
        jobs.plan(any, UploadJobs.LONGEST_WAIT_MS)
        assertTrue("it sits out a short one", first in system.running)
        jobs.plan(any, LONG)
        assertEquals("the system adds no wait of its own", listOf(first), system.finished)
        assertEquals(LONG, system.waiting.values.single().startsIn)
        assertTrue(jobs.isCovered(any))

        // What the system still says about the old one changes nothing.
        assertFalse(jobs.stopped(first, isByClimber = false))
        assertTrue(jobs.isCovered(any))
        val second = start()
        assertFalse(jobs.stopped(first, isByClimber = true))
        assertEquals(second, jobs.running(any))
        jobs.plan(any, LONG)
        assertEquals(1, system.waiting.size)
    }

    @Test
    fun `a pause ends a user-initiated job too, and many of them add nothing`() {
        jobs.plan(any, 0)
        assertTrue(system.waiting.values.single().isUserInitiated)
        repeat(10) { round ->
            val id = start()
            jobs.plan(any, LONG)
            assertEquals("each one is over", round + 1, system.finished.size)
            val (next, asked) = system.waiting.entries.single()
            assertTrue("and another begins", next != id)
            assertEquals("after our own pause and no longer", LONG, asked.startsIn)
            assertFalse("which only an ordinary one can wait for", asked.isUserInitiated)
            assertTrue(jobs.isCovered(any))
        }
    }

    @Test
    fun `the climber coming back replaces one that waits, and leaves one that runs`() {
        system.knowsUserInitiated = false
        jobs.plan(any, LONG)
        jobs.plan(wifi, 0)
        val running = system.waiting.keys.last()
        system.run(running)
        assertTrue(jobs.started(running, running))
        system.knowsUserInitiated = true
        jobs.climberIsBack()
        jobs.plan(any, 0)
        jobs.plan(wifi, 0)
        val asked = system.waiting.values.single()
        assertTrue(asked.isUserInitiated && asked.startsIn == 0L)
        assertEquals(running, jobs.running(wifi))
    }

    @Test
    fun `one from an earlier run of the app is taken for what it is, or cancelled`() {
        jobs.plan(any, 0)
        jobs = UploadJobs(system)
        start()
        assertTrue(jobs.maySend(any))
        jobs.plan(any, null)
        jobs.plan(wifi, 0)
        jobs = UploadJobs(system)
        jobs.plan(wifi, null)
        assertTrue(system.isEmpty)
        assertFalse("none of ours", jobs.started(1, 1))
        assertNull(jobs.running(any))
    }

    @Test
    fun `a job for Wi-Fi lets both send, one for any network only its own`() {
        jobs.plan(wifi, 0)
        start()
        system.isOnScreen = false
        assertTrue(jobs.maySend(wifi) && jobs.maySend(any))
        assertFalse("but it says nothing about later", jobs.isCovered(any))
        jobs.plan(any, 0)
        assertTrue(jobs.isCovered(any))
        jobs.plan(wifi, null)
        start()
        assertTrue(jobs.maySend(any))
        assertFalse(jobs.maySend(wifi))
    }
}
