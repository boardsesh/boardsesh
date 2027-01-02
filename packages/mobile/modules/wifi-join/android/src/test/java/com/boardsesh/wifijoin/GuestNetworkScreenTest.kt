package com.boardsesh.wifijoin

import android.app.Activity
import android.provider.Settings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class GuestNetworkScreenTest {
    private val screens = GuestNetworkScreens()
    private val outcomes = mutableListOf<GuestJoinOutcome>()
    private val requestCodes = mutableListOf<Int>()

    private fun ask() = screens.ask({ outcomes += it }) { requestCodes += it }

    @Test
    fun `reads what the screen answered`() {
        fun saved(vararg codes: Int) = guestJoinOutcomeOf(Activity.RESULT_OK, codes.toList())
        assertEquals(GuestJoinOutcome.SAVED, saved(Settings.ADD_WIFI_RESULT_SUCCESS))
        assertEquals(GuestJoinOutcome.ALREADY_SAVED, saved(Settings.ADD_WIFI_RESULT_ALREADY_EXISTS))
        assertEquals(GuestJoinOutcome.FAILED, saved(Settings.ADD_WIFI_RESULT_ADD_OR_UPDATE_FAILED))
        assertEquals(GuestJoinOutcome.SAVED, guestJoinOutcomeOf(Activity.RESULT_OK, null))
        assertEquals(GuestJoinOutcome.DECLINED, guestJoinOutcomeOf(Activity.RESULT_CANCELED, null))
    }

    @Test
    fun `settles once, and only for its own screen`() {
        ask()
        screens.onResult(1, Activity.RESULT_OK) { listOf(0) }
        assertTrue(outcomes.isEmpty())
        screens.onResult(requestCodes.last(), Activity.RESULT_OK) { listOf(0) }
        screens.onResult(requestCodes.last(), Activity.RESULT_CANCELED) { null }
        assertEquals(listOf(GuestJoinOutcome.SAVED), outcomes)
    }

    @Test
    fun `a second screen ends the first, whose late answer counts for nothing`() {
        ask()
        ask()
        assertNotEquals(requestCodes[0], requestCodes[1])
        screens.onResult(requestCodes[0], Activity.RESULT_OK) { listOf(0) }
        assertEquals(listOf(GuestJoinOutcome.FAILED), outcomes)
        screens.onResult(requestCodes[1], Activity.RESULT_CANCELED) { null }
        assertEquals(listOf(GuestJoinOutcome.FAILED, GuestJoinOutcome.DECLINED), outcomes)
    }

    @Test
    fun `tells a name or password Android won't take from a screen that won't open`() {
        screens.ask({ outcomes += it }) { throw IllegalArgumentException("passphrase") }
        screens.ask({ outcomes += it }) { throw IllegalStateException("no activity") }
        screens.ask({ outcomes += it }) { throw NoSystemScreenException() }
        assertEquals(
            listOf(GuestJoinOutcome.INVALID, GuestJoinOutcome.FAILED, GuestJoinOutcome.UNSUPPORTED),
            outcomes,
        )
    }

    @Test
    fun `teardown ends a request still waiting`() {
        screens.cancel()
        ask()
        screens.cancel()
        assertEquals(listOf(GuestJoinOutcome.FAILED), outcomes)
    }
}
