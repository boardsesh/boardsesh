package com.boardsesh.companionpairing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CompanionPickSessionTest {
    private val session = CompanionPickSession()
    private val outcomes = mutableListOf<PickOutcome>()
    private val picked = PickOutcome.Picked("AA:BB:CC:DD:EE:FF", "Kilter Board#751737@3", -60)

    private fun begin() = session.begin { outcomes += it }

    @Test
    fun `a chooser's answer settles the pick once`() {
        val pick = begin()
        assertTrue(session.openChooser(pick))
        session.settleChooser(pick, picked)
        session.settleChooser(pick, PickOutcome.Cancelled)
        assertEquals(listOf<PickOutcome>(picked), outcomes)
    }

    @Test
    fun `silence before the chooser ends as nothing found`() {
        val pick = begin()
        session.settleBeforeChooser(pick, PickOutcome.NoneFound)
        assertEquals(listOf<PickOutcome>(PickOutcome.NoneFound), outcomes)
        assertFalse(session.openChooser(pick))
    }

    @Test
    fun `an open chooser is not closed by the timer or the callback`() {
        val pick = begin()
        session.openChooser(pick)
        session.settleBeforeChooser(pick, PickOutcome.NoneFound)
        session.settleBeforeChooser(pick, PickOutcome.Failed)
        assertTrue(outcomes.isEmpty())
        session.settleChooser(pick, picked)
        assertEquals(listOf<PickOutcome>(picked), outcomes)
    }

    @Test
    fun `only one chooser opens for a pick`() {
        val pick = begin()
        assertTrue(session.openChooser(pick))
        assertFalse(session.openChooser(pick))
    }

    @Test
    fun `a new pick cancels the one before, whose late answers count for nothing`() {
        val first = begin()
        session.openChooser(first)
        val second = begin()
        assertEquals(listOf<PickOutcome>(PickOutcome.Cancelled), outcomes)
        session.settleChooser(first, picked)
        session.settleBeforeChooser(first, PickOutcome.NoneFound)
        assertEquals(1, outcomes.size)
        session.settleChooser(second, picked)
        assertEquals(listOf(PickOutcome.Cancelled, picked), outcomes)
    }

    @Test
    fun `the result code says why the chooser closed`() {
        assertEquals(PickOutcome.Cancelled, CompanionPickSession.outcomeForResult(0))
        assertEquals(PickOutcome.Cancelled, CompanionPickSession.outcomeForResult(1))
        assertEquals(PickOutcome.NoneFound, CompanionPickSession.outcomeForResult(2))
        assertEquals(PickOutcome.Failed, CompanionPickSession.outcomeForResult(3))
    }
}
