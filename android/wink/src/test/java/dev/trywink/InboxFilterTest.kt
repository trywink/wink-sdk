package dev.trywink

import org.junit.Assert.*
import org.junit.Test

class InboxFilterTest {
    @Test fun restingShowsConfirmedHopsWithoutGrantingLiveActions() {
        val old = ConnectionInfo("a", "d", false, false, false, false, "", resting = true, checkedAt = 10L)
        assertEquals("Online", old.cloudLabel)
        assertTrue(old.pathDescription().contains("Last connection · "))
        assertFalse(old.online || old.canTest || old.ready)
        assertNull(old.liveRemaining(11L))
        val live = ConnectionInfo("a", "d", true, false, false, false, "", checkedAt = 10L)
        assertEquals(180_000L, live.liveRemaining(10L))
        assertEquals(1L, live.liveRemaining(180_009L))
    }

    @Test fun visualHistoryIsScopedToTheBindingAndNeverGrantsLiveCapabilities() {
        var record: ByteArray? = null
        val journal = object : PairingJournal {
            override fun read() = record
            override fun create(data: ByteArray) { assertNull(record); record = data }
            override fun update(data: ByteArray) { assertNotNull(record); record = data }
        }
        fun restore(channel: String = "a", device: String = "d") =
            ConnectionHistory(channel, device) { journal }
        val host = HostPresence(true).hear(HostPresence.Attendance(10L, 10L, true, false, null))
        restore().remember(host, 10L)
        val restored = restore()
        assertEquals(LastHost.READY, restored.last)
        assertEquals(10L, restored.at)
        assertNull(restore(channel = "b").last)
        assertNull(restore(device = "new").last)
        val old = ConnectionInfo("a", "d", false, false, false, true, "", resting = true,
            checkedAt = restored.at, lastHost = restored.last)
        assertTrue(old.showsCloud && old.showsComputer && old.showsAgent)
        assertFalse(old.online || old.verified || old.canTest || old.ready)
        assertEquals("Ready", old.agentLabel)
        val fresh = ConnectionInfo("a", "d", true, false, false, false, "", connected = false,
            lastHost = restored.last)
        assertFalse(fresh.showsComputer || fresh.showsAgent)
        restored.remember(HostPresence(false), 11L)
        assertEquals(LastHost.OFFLINE, restore().last)
        restored.remember(HostPresence(true).hear(HostPresence.Attendance(12L, 12L, false, true, null)), 12L)
        val echo = ConnectionInfo("a", "d", true, true, true, true, "", resting = true,
            checkedAt = restore().at, lastHost = restore().last)
        assertEquals("Echo · no AI", echo.agentLabel)
        assertFalse(echo.canTest || echo.online || echo.echo)
        record = byteArrayOf(1)
        assertNull(restore().last)
        val unavailable = ConnectionHistory("a", "d") { error("Unavailable") }
        unavailable.remember(host, 20L)
        assertEquals(LastHost.READY, unavailable.last)
    }

    @Test fun inboxTabsReserveLongLabelsBeforeSharingTheRest() {
        assertArrayEquals(intArrayOf(95, 94, 113), inboxTabWidths(302, intArrayOf(60, 92, 113)))
        assertArrayEquals(intArrayOf(113, 94, 95), inboxTabWidths(302, intArrayOf(113, 92, 60)))
        assertArrayEquals(intArrayOf(89, 100, 113), inboxTabWidths(302, intArrayOf(60, 100, 113)))
        assertArrayEquals(intArrayOf(102, 102, 102), inboxTabWidths(306, intArrayOf(60, 92, 98)))
        assertNull(inboxTabWidths(236, intArrayOf(53, 84, 100)))
    }

    @Test fun inboxTabsUseEveryPixelAndRespectTheMinimumAtAnyDensity() {
        for (scale in 1..3) {
            for (labels in listOf(intArrayOf(44, 44, 44), intArrayOf(44, 87, 107), intArrayOf(109, 88, 59))) {
                val minimum = IntArray(3) { labels[it] * scale }
                for (room in minimum.sum()..(355 * scale)) {
                    val widths = requireNotNull(inboxTabWidths(room, minimum))
                    assertEquals(room, widths.sum())
                    for (i in widths.indices) {
                        assertTrue(widths[i] >= minimum[i])
                        if (widths[i] > minimum[i]) assertTrue(widths[i] <= widths.min() + 1)
                    }
                }
            }
        }
    }

    @Test fun actionsStayBoundToTheSameWaitingTaskAndReceipt() {
        val target = WaitingTarget("A", true)
        for (state in Delivery.State.entries) {
            assertEquals(state == Delivery.State.WAITING, target.matches("A", true, state))
            assertFalse(target.matches("B", true, state))
            assertFalse(target.matches("A", false, state))
            assertFalse(target.matches(null, true, state))
            assertFalse(WaitingTarget("", true).matches("", true, state))
        }
    }

    @Test fun inboxUsesSafeMarginsAndKeepsWidePanelsCentred() {
        for (scale in 1..3) {
            fun place(width: Int, left: Int = 0, right: Int = 0) =
                inboxPlacement(width * scale, left * scale, right * scale, 16 * scale, 440 * scale)
            assertEquals(InboxPlacement(288 * scale, 16 * scale, true), place(320))
            assertEquals(InboxPlacement(358 * scale, 16 * scale, true), place(390))
            assertEquals(InboxPlacement(334 * scale, 0, true), place(390, 40, 8))
            assertEquals(InboxPlacement(334 * scale, 8 * scale, true), place(390, 8, 40))
            assertEquals(InboxPlacement(440 * scale, 180 * scale, false), place(800))
        }
    }

    @Test fun onlyTheCompletedTimeStaysTogetherOnTheNextLine() {
        assertEquals("Reply ready · just\u00a0now", inboxDetail("Reply ready · just now", InboxEntry.Result.REPLIED, isSummary = true))
        assertEquals("Reply ready · 5m\u00a0ago", inboxDetail("Reply ready · 5m ago", InboxEntry.Result.REPLIED, isSummary = true))
        assertEquals("Reply ready", inboxDetail("Reply ready", InboxEntry.Result.REPLIED, isSummary = true))
        assertEquals("Ask · some words", inboxDetail("Ask · some words", InboxEntry.Result.QUESTION, isSummary = true))
    }

    @Test fun repliesKeepUserSpacesEvenWhenTheyLookLikeAStatus() {
        for (text in listOf("ACK Android · UI 🔵", "Reply ready · just now", "One · two · three four")) {
            assertEquals(text, inboxDetail(text, InboxEntry.Result.REPLIED, isSummary = false))
        }
    }

    @Test fun connectionMotionHonorsAccessibilitySettings() {
        assertTrue(queuePulseEnabled(true, false))
        assertFalse(queuePulseEnabled(false, false))
        assertFalse(queuePulseEnabled(true, true))
        assertFalse(queuePulseEnabled(false, true))
    }

    @Test fun weeklyQuotaUsesBothBucketsAndExpiresWithoutRoundingUp() {
        val now = System.currentTimeMillis()
        val usage = WeeklyUsage(70, 50, 149, 150, now + 604_800_000L)
        assertEquals("<1%", usage.remainingPercent)
        assertTrue(usage.current(now))
        assertFalse(usage.current(now - 1))
        assertFalse(usage.current(usage.resetAt))
        assertTrue(usage.copy(messages = 110).isLow)
        assertFalse(usage.copy(messages = 108).isLow)
        assertEquals("0%", usage.copy(messages = 150).remainingPercent)
        assertEquals("100%", WeeklyUsage(0, Int.MAX_VALUE, 0, Int.MAX_VALUE, now).remainingPercent)
        val info = ConnectionInfo("", "", false, false, false, false, "", resting = true, usage = usage)
        assertTrue(info.pathDescription().contains("Weekly quota remaining: <1%"))
        val expired = ConnectionInfo("", "", true, false, false, false, "", usage = usage.copy(resetAt = now))
        assertNull(expired.quota)
        assertFalse(expired.pathDescription().contains("Weekly quota"))
    }

    @Test fun restoredConnectionsRequireFreshEvidenceForEachHop() {
        val old = ConnectionInfo("", "", true, true, true, true, "", resting = true, checkedAt = 10L)
        assertFalse(old.online || old.verified || old.canTest || old.echo || old.ready)
        assertTrue(old.notice(11L)!!.startsWith("Last connection · "))
        assertEquals("Not updated", old.notice(9L))
        assertTrue(old.pathDescription().contains("Computer, unknown"))
        val unknown = ConnectionInfo("", "", false, false, false, false, "")
        assertEquals("Unknown", unknown.cloudLabel)
        val echo = ConnectionInfo("", "", true, true, true, true, "", connected = true)
        assertTrue(echo.canTest && !echo.ready)
        assertEquals("Echo only", echo.notice())
        val ready = ConnectionInfo("", "", true, true, false, false, "", attended = true, connected = true)
        assertTrue(ready.ready)
        assertNull(ready.notice())
        val idle = ConnectionInfo("", "", true, true, false, false, "", connected = true)
        assertEquals("Not listening", idle.agentLabel)
    }

    @Test fun hostFactsOverrideEarlierSignedPresence() {
        val absent = ConnectionInfo("", "", true, true, true, true, "")
        assertFalse(absent.reachesComputer || absent.canTest)
        assertEquals("Unknown", absent.computerLabel)
        val away = ConnectionInfo("", "", true, true, false, false, "", attended = true, connected = false, since = 100L)
        assertEquals("Offline", away.computerLabel)
        assertTrue(away.notice()!!.startsWith("Computer offline since "))
        assertFalse(away.ready)
        assertTrue(away.pathDescription().contains("Computer, offline. Agent, Unknown."))
        val never = ConnectionInfo("", "", true, false, false, false, "", connected = false)
        assertEquals("Your computer has never connected", never.notice())
        val waiting = ConnectionInfo("", "", true, false, false, false, "", connected = true)
        assertTrue(waiting.reachesComputer && !waiting.ready)
        assertEquals("Waiting for agent status", waiting.notice())
    }

    @Test fun attendanceIsBoundToTheCurrentConnectionAndLocalArrival() {
        val pulse = HostPresence.Attendance(1L, 10_000L, true, false, null)
        val unknown = HostPresence().hear(pulse)
        assertNull(unknown.signal(10_001L))
        val up = unknown.take(true, 5L, 10_002L)
        assertEquals(pulse, up.signal(10_002L))
        assertNull(up.signal(9_999L))
        assertNull(up.signal(86_410_000L))
        assertEquals(pulse, up.signal(86_409_999L))
        assertNull(up.take(false, 20L, 10_003L).take(true, 21L, 10_004L).signal(10_005L))
        assertNull(up.take(true, 6L, 15_001L).signal(15_002L))
        assertEquals(pulse, up.take(true, 6L, 15_000L).signal(15_001L))
        assertEquals(pulse, up.hear(pulse.copy(at = 0L, attended = false)).signal(10_003L))
    }

    @Test fun activeAndSavedItemsAreNotCountedTwice() {
        for (state in Delivery.State.entries) {
            val all = InboxFilter.ALL.count(state, 2)
            val queued = InboxFilter.OUTBOX.count(state, 2)
            val active = InboxFilter.ACTIVE.count(state, 2)
            assertTrue(queued + active <= 1)
            assertEquals(if (state in setOf(Delivery.State.READY, Delivery.State.REPLIED, Delivery.State.ASKING, Delivery.State.REVOKED)) 2 else 3, all)
            assertEquals(if (state == Delivery.State.ASKING) 1 else all - 2, queued + active)
        }
    }
}
