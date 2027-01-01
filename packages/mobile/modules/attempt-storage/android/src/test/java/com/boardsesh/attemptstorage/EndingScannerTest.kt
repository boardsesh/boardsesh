package com.boardsesh.attemptstorage

import java.io.File
import java.nio.file.Files
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class EndingScannerTest {
    @get:Rule val sandbox = TemporaryFolder()
    private val scanner = EndingScanner()
    private val unavailable = mapOf("unavailable" to 1.0)

    @After fun shutdown() = scanner.close()

    private fun review(token: String, heat: Int = 0, read: (Scan) -> Reading): CompletableFuture<Reading> {
        val reply = CompletableFuture<Reading>()
        scanner.start(token, { heat }, { reply.complete(it) }, read)
        return reply
    }

    private fun CompletableFuture<Reading>.answer(): Reading = get(5, TimeUnit.SECONDS)

    @Test
    fun cancelledAndReusedTokensCannotOpenMoviesOrDeliverLateResults() {
        val first = scanner.reserve()
        scanner.cancel(first)
        assertEquals(unavailable, review(first) { error("must not run") }.answer())
        val token = scanner.reserve()
        val started = CountDownLatch(1)
        val allow = CountDownLatch(1)
        val stale = review(token) {
            started.countDown()
            allow.await(5, TimeUnit.SECONDS)
            mapOf("rank" to 1.0)
        }
        assertTrue(started.await(5, TimeUnit.SECONDS))
        assertEquals(unavailable, review(token) { error("duplicate") }.answer())
        val next = scanner.reserve()
        scanner.cancel(token)
        val current = review(next) { emptyMap() }
        assertFalse(current.isDone)
        allow.countDown()
        assertEquals(unavailable, stale.answer())
        assertEquals(mapOf("device" to 3.0), current.answer())
    }

    @Test
    fun optionalPassStopsEarlierAndInterruptionPreservesAnAmbiguousPerson() {
        fun hot(heat: Int, optional: Boolean) = review(scanner.reserve(), heat) {
            it.sawPair = true
            it.checkHeat(optional)
            emptyMap()
        }.answer()
        assertEquals(mapOf("device" to 3.0), hot(3, false))
        for (answer in listOf(hot(3, true), hot(4, false))) {
            assertEquals(1.0, answer["cooling"])
            assertEquals(1.0, answer["reviewOnlyInterrupted"])
            assertEquals(1.0, answer["unavailable"])
        }
        assertEquals(mapOf("device" to 3.0, "unreadable" to 1.0),
            review(scanner.reserve()) { error("content://private") }.answer())
    }

    @Test
    fun localMoviesCannotEscapeTheirAccount() {
        val id = UUID.randomUUID().toString()
        val files = AttemptFiles(sandbox.root, "e".repeat(64))
        assertThrows(AttemptException::class.java) { files.movie("../$id") }
        assertThrows(AttemptException::class.java) { files.movie(id) }
        val target = File(files.directory, "$id.mp4")
        Files.createSymbolicLink(target.toPath(), sandbox.newFile().toPath())
        assertThrows(AttemptException::class.java) { files.movie(id) }
    }

    @Test
    fun onlyAConfirmedIsolatedGapGetsAManualReplay() {
        // Same upright timeline as IsolatedReplayTests on iOS.
        fun movie(drop: Double = 12.125) = List(152) { index ->
            val time = index / 8.0
            val hip = if (time < drop) 0.35 else 0.78
            PoseFrame(time, 1, doubleArrayOf(0.45, hip - 0.2, 1.0), doubleArrayOf(0.55, hip - 0.2, 1.0),
                doubleArrayOf(0.5, hip, 1.0))
        }
        val original = movie().toMutableList()
        original[90] = PoseFrame(11.25, 2)
        fun check(other: List<PoseFrame>?) = AttemptEnding.reviewPasses(
            original, 720, 1280, 0.0, 19.0, FramedFinish(0.0, 19.0),
        ) { other }
        assertEquals(mapOf("reviewOnlyStartMs" to 8500.0), check(movie()))
        assertEquals(AttemptEnding.crowded, check(null))
        assertEquals(AttemptEnding.crowded, check(movie(12.5)))
        original[93] = PoseFrame(11.625, 2)
        assertEquals(AttemptEnding.crowded, check(movie()))
    }

    @Test
    fun mapsPaddedPortraitJointsBackToTheMovieAndWithholdsAllBodiesInACrowd() {
        val input = PoseInput(720, 1280)
        assertEquals(160, input.columns)
        assertEquals(256, input.rows)
        val bodies = Array(6) { FloatArray(56) }
        fun point(index: Int, x: Float, y: Float) {
            bodies[0][3 * index] = y
            bodies[0][3 * index + 1] = x * 144 / 160
            bodies[0][3 * index + 2] = 0.9f
        }
        bodies[0][55] = 0.75f
        point(7, 0.5f, 0.5f)
        point(9, 0.5f, 0.25f)
        point(10, 1.05f, 0.4f)
        point(11, 0.4f, 0.5f)
        point(12, 0.6f, 0.6f)
        point(13, 0.5f, 0.8f)
        val one = input.read(bodies, 1.0, true)
        assertArrayEquals(doubleArrayOf(0.5, 0.17, 0.9), one.left, 1e-6)
        assertArrayEquals(doubleArrayOf(0.5, 0.55, 0.9), one.torso, 1e-6)
        assertNull(one.rightWrist)
        assertNotNull(one.knees?.first)
        assertNull(input.read(bodies, 1.0, false).knees)
        bodies[1][55] = 0.3f
        assertEquals(PoseFrame(2.0, 2), input.read(bodies, 2.0, true))
    }
}
