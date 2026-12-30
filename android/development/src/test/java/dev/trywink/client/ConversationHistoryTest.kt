package dev.trywink.client

import dev.trywink.InboxEntry
import org.junit.Assert.*
import org.junit.Test

class ConversationHistoryTest {
    private val a = "20261229T120000Z-0001"
    private val b = "20261229T120000Z-0002"
    private fun InboxLog.add(id: String) {
        rootId = id
        rootText = "Original $id"
        lastMessage = "Message $id"
        notes.clear()
        appendNotes(mapOf("reply:$id" to "Note $id"))
        record("Same title", "Reply $id", result = InboxEntry.Result.REPLIED)
        entries.first().threadId = id
        remember(entries.first())
    }

    @Test fun archivedRootSurvivesRestartWithoutBorrowingOtherNotes() {
        val log = InboxLog().apply { add(a); add(b) }
        val restored = InboxLog.decode(log.encode())
        assertThrows(IllegalStateException::class.java) { restored.resume(log.entries.last()) }
        assertEquals(b, restored.rootId)
        restored.resume(restored.entries.last())
        assertEquals(a, restored.rootId)
        assertEquals("Original $a", restored.rootText)
        assertEquals("Message $a", restored.lastMessage)
        assertEquals(mapOf("reply:$a" to "Note $a"), restored.notes)
        restored.resume(restored.entries.first())
        assertEquals(mapOf("reply:$b" to "Note $b"), restored.notes)
    }

    @Test fun transcriptsDoNotReduceJournalCapacity() {
        val log = InboxLog()
        repeat(InboxLog.LIMIT) { index ->
            val root = "20261229T120000Z-" + index.toString(16).padStart(4, '0')
            log.add(root)
            log.rootText = "a".repeat(60_000)
            log.lastMessage = "b".repeat(60_000)
            log.remember(log.entries.first())
        }
        val bytes = log.encode()
        assertTrue(bytes.size <= InboxLog.MAX_BYTES)
        val restored = InboxLog.decode(bytes)
        assertEquals(InboxLog.LIMIT, restored.entries.size)
        assertNotNull(restored.entries.first().transcript)
        assertNull(restored.entries.last().transcript)
    }

    @Test fun terminalStatesRefuseHistoryBeforeSubmittingTextOrMedia() {
        for (progress in listOf(InboxLog.Progress.FAILED, InboxLog.Progress.CANCELLED, InboxLog.Progress.FAILED_ATTACHMENT)) {
            val client = DeviceClient(RelayOrigin("https://test.example")) { error("unexpected journal write") }
            val log = InboxLog().apply { add(a); add(b) }
            log.progress = progress
            if (progress == InboxLog.Progress.FAILED) log.retryOf = b
            fun field(name: String, value: Any) = DeviceClient::class.java.getDeclaredField(name).apply {
                isAccessible = true
                set(client, value)
            }
            field("inbox", log)
            field("channel", ByteArray(16))
            field("answer", "Failure B")
            field("question", "Task B")
            val ctor = Class.forName("dev.trywink.client.WinkDevelopment\$Exchange")
                .getDeclaredConstructor(DeviceClient::class.java, Boolean::class.javaPrimitiveType)
            ctor.isAccessible = true
            val exchange = ctor.newInstance(client, false) as dev.trywink.Delivery
            val prior = dev.trywink.Wink.delivery
            dev.trywink.Wink.delivery = exchange
            try {
                assertEquals(dev.trywink.Delivery.State.REPLIED, exchange.state)
                val history = exchange as dev.trywink.HistoryReplies
                assertFalse(history.canReplyToHistory)
                val voice = dev.trywink.Clip(byteArrayOf(1), 128)
                val video = dev.trywink.Clip(byteArrayOf(2), 128)
                val entry = exchange.history.first { it.threadId == a }
                val before = log.encode()
                for (media in listOf(null, dev.trywink.Recordings(voice = voice), dev.trywink.Recordings(video = video))) {
                    assertFalse(history.replyTo(entry, "Next", null, media) { fail("unexpected save") })
                    assertEquals(dev.trywink.Delivery.State.REPLIED, exchange.state)
                    assertEquals("Failure B", exchange.answer)
                }
                assertArrayEquals(before, log.encode())
                assertEquals(progress == InboxLog.Progress.FAILED, exchange.canResend)
                assertEquals(b, log.rootId)
            } finally {
                dev.trywink.Wink.delivery = prior
                exchange.close()
            }
        }
    }

    @Test fun oldRowsCannotBecomeReplyTargets() {
        val log = InboxLog().apply { add(a); add(b); add(a) }
        val stale = log.entries.last()
        assertNull(stale.transcript)
        assertThrows(IllegalStateException::class.java) { log.resume(stale) }
        log.record("Legacy", "Reply", result = InboxEntry.Result.REPLIED)
        val restored = InboxLog.decode(log.encode())
        assertThrows(IllegalStateException::class.java) { restored.resume(restored.entries.first()) }
        restored.entries[1].threadId = b
        assertThrows(IllegalStateException::class.java) { restored.resume(restored.entries[1]) }
        assertEquals(a, restored.rootId)
    }

    private fun restoredClient(log: InboxLog): DeviceClient {
        val client = DeviceClient(RelayOrigin("https://test.example")) { error("unexpected journal write") }
        fun field(name: String, value: Any) = DeviceClient::class.java.getDeclaredField(name).apply {
            isAccessible = true
            set(client, value)
        }
        field("inbox", InboxLog.decode(log.encode()))
        field("channel", ByteArray(16))
        field("answer", log.entries.first().reply)
        field("question", log.entries.first().text)
        return client
    }

    private fun InboxLog.cancel(receipt: String?) {
        rootId = b
        rootText = "Original B"
        notes.clear()
        lastMessage = ""
        progress = InboxLog.Progress.CANCELLED
        retire(b)
        record("Corrected B", "Cancelled", result = InboxEntry.Result.CANCELLED)
        entries.first().threadId = b
        remember(entries.first(), receipt)
    }

    @Test fun onlyOriginalMayBeChangedAfterCorrectionReceipt() {
        val log = InboxLog().apply {
            add(b)
            progress = InboxLog.Progress.CORRECTION_SENT
            awaitingRoot = b
        }
        val client = restoredClient(log)
        assertEquals(b, client.waitingFor)
        assertFalse(client.received)
        assertTrue(client.acceptsFollowUp)
        assertFalse(client.canContinueCurrent)
        assertFalse(client.canReplyToHistory)
        log.awaitingRoot = a
        assertFalse(restoredClient(log).acceptsFollowUp)
        log.awaitingRoot = b
        log.progress = InboxLog.Progress.CANCELLATION_SENT
        assertFalse(restoredClient(log).acceptsFollowUp)
    }

    @Test fun confirmedCancellationResumesOnlyItsOwnRootAfterRestart() {
        val log = InboxLog().apply { add(a); cancel(b) }
        val client = restoredClient(log)
        val archived = client.entries.last()
        assertTrue(client.canContinueCurrent)
        assertFalse(client.canReplyToHistory)
        assertEquals("Original B", client.conversation?.text)
        assertThrows(IllegalStateException::class.java) { client.selectReply(client.channelId, a, archived) }
        assertThrows(IllegalStateException::class.java) { client.selectReply(client.channelId, a, null) }
        assertThrows(IllegalStateException::class.java) { client.selectReply("1".repeat(32), b, null) }
        client.selectReply(client.channelId, b, null)
        assertEquals(b, client.conversation?.root)
        assertTrue(client.notes.isEmpty())
        assertEquals("Cancelled", client.answer)
        assertFalse(client.canResend)
        log.progress = InboxLog.Progress.NONE
        log.add(a)
        val newer = restoredClient(log)
        val cancelled = newer.entries.first { it.threadId == b }
        newer.selectReply(newer.channelId, b, cancelled)
        assertEquals(b, newer.conversation?.root)
        assertEquals("Cancelled", newer.answer)
        log.progress = InboxLog.Progress.FAILED
        log.retryOf = a
        val retry = restoredClient(log)
        assertTrue(retry.canResend)
        assertThrows(IllegalStateException::class.java) {
            retry.selectReply(retry.channelId, b, retry.entries.first { it.threadId == b })
        }
        assertTrue(retry.canResend)
        assertEquals("Reply $a", retry.answer)
    }

    @Test fun neitherUnrelatedCancellationNorLocalWithdrawalCreatesAReplyTarget() {
        for (receipt in listOf(a, null)) {
            val client = restoredClient(InboxLog().apply { add(a); cancel(receipt) })
            assertNull(client.conversation)
            assertFalse(client.canContinueCurrent)
            assertNull(client.entries.first().transcript)
            assertThrows(IllegalStateException::class.java) { client.selectReply(client.channelId, b, null) }
        }
        val log = InboxLog().apply {
            add(a)
            rootId = b
            retire(b)
            record("Unsent B", "", withdrawn = true)
        }
        val client = restoredClient(log)
        assertNull(client.conversation)
        assertNull(client.entries.first().transcript)
        assertThrows(IllegalStateException::class.java) {
            client.selectReply(client.channelId, b, client.entries.first())
        }
        assertNull(client.conversation)
    }
}
