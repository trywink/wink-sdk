package dev.trywink.client

import dev.trywink.ConnectionInfo
import dev.trywink.Delivery
import dev.trywink.InboxEntry
import dev.trywink.InboxEntry.ParallelState
import dev.trywink.countLabel
import dev.trywink.pendingCount
import java.lang.reflect.Proxy
import org.junit.Assert.*
import org.junit.Test

class PendingCountTest {
    private val id = "20261229T120000Z-0002"
    private val first = "20261229T120000Z-0001"

    // Model the headers of records that have already passed open(), as stored in the local journal.
    private fun header(kind: Int, phase: Int, owner: String) = ByteArray(4917).apply {
        this[6] = kind.toByte()
        this[7] = phase.toByte()
        id.encodeToByteArray().copyInto(this, 24)
        owner.encodeToByteArray().copyInto(this, 45)
    }

    private fun delivery(state: Delivery.State, pending: Boolean = false, secondary: InboxEntry? = null,
        checking: Delivery.State? = null) =
        Proxy.newProxyInstance(Delivery::class.java.classLoader, arrayOf(Delivery::class.java)) { _, method, _ ->
            when (method.name) {
                "getState" -> state
                "getHasUnavailableTask" -> pending
                "getConnectionInfo" -> checking?.let {
                    ConnectionInfo("channel", "device", false, false, false, false, "", checkingHistory = it)
                }
                "getParallel" -> secondary
                else -> error(method.name)
            }
        } as Delivery

    @Test fun onlyFinalReceiptForSecondaryTaskEndsTheCountAfterRestoration() {
        val client = DeviceClient(RelayOrigin("https://test.example")) { error("unexpected journal write") }
        val log = InboxLog().apply { parallel = InboxLog.Parallel(header(1, 0, first), "Second", byteArrayOf()) }
        fun checkPhase(expected: ParallelState, count: Int) {
            DeviceClient::class.java.getDeclaredField("inbox").apply {
                isAccessible = true
                set(client, InboxLog.decode(log.encode()))
            }
            val row = checkNotNull(client.parallel)
            assertEquals(expected, row.parallelState)
            assertEquals(count, delivery(Delivery.State.WAITING, secondary = row).pendingCount())
        }
        checkPhase(ParallelState.QUEUED, 2)
        log.parallel!!.accepted = true
        checkPhase(ParallelState.ACTIVE, 2)
        for (envelope in listOf(header(2, 1, id), header(3, 0, id), header(2, 2, first), header(3, 2, id))) {
            log.buffered.add(envelope)
            checkPhase(ParallelState.ACTIVE, 2)
        }
        log.buffered.add(header(2, 2, id))
        checkPhase(ParallelState.FINISHED, 1)
        log.buffered.add(header(2, 1, id))
        checkPhase(ParallelState.FINISHED, 1)
    }

    @Test fun noPhantomTaskWhenAccessIsBlockedAndNoParsingOfDisplayText() {
        assertEquals(0, delivery(Delivery.State.UNAVAILABLE).pendingCount())
        assertEquals(1, delivery(Delivery.State.UNAVAILABLE, pending = true).pendingCount())
        val row = InboxEntry("Second", "Response received", false).also { it.parallelState = ParallelState.ACTIVE }
        assertEquals(1, delivery(Delivery.State.UNAVAILABLE, secondary = row).pendingCount())
        assertEquals(2, delivery(Delivery.State.ASKING, secondary = row).pendingCount())
        assertEquals(0, delivery(Delivery.State.REVOKED, true, row).pendingCount())
    }

    @Test fun accessChecksAndRecoveryPreserveTheCountAcrossTransientStates() {
        for (pending in listOf(false, true)) {
            val expected = if (pending) 1 else 0
            for (state in listOf(Delivery.State.UNAVAILABLE, Delivery.State.CHECKING, Delivery.State.UNAVAILABLE)) {
                assertEquals(expected, delivery(state, pending).pendingCount())
            }
            val row = InboxEntry("Other", "Any text", false).also { it.parallelState = ParallelState.ACTIVE }
            assertEquals(expected + 1, delivery(Delivery.State.CHECKING, pending, row).pendingCount())
            row.parallelState = ParallelState.FINISHED
            assertEquals(expected, delivery(Delivery.State.CHECKING, pending, row).pendingCount())
        }
        for (previous in listOf(Delivery.State.READY, Delivery.State.REPLIED)) {
            assertEquals(0, delivery(Delivery.State.CHECKING, checking = previous).pendingCount())
        }
        for (state in listOf(Delivery.State.ASKING, Delivery.State.WAITING)) {
            assertEquals(1, delivery(state, true).pendingCount())
            assertEquals(1, delivery(Delivery.State.CHECKING, true).pendingCount())
        }
        assertEquals(0, delivery(Delivery.State.READY).pendingCount())
        assertEquals(0, delivery(Delivery.State.REPLIED).pendingCount())
    }

    @Test fun legacySpeechIncludesCountWithoutRepeatingModernStateDescription() {
        for (label in listOf("Instructions", "Inbox", "Agent is asking you")) {
            for (api in 28..29) {
                assertEquals("$label, 2", countLabel(label, 2, api))
                assertEquals(label, countLabel(label, 0, api))
            }
            assertEquals(label, countLabel(label, 2, 30))
        }
    }
}
