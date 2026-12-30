package dev.trywink

import org.junit.Assert.*
import org.junit.Test

class PairingIndexTest {
    private val slot = "00".repeat(16)
    private val old = "ab".repeat(16)
    private val next = "cd".repeat(16)
    private val history = byteArrayOf(1, 2, 3)
    private val authorized = byteArrayOf(4, 5, 6)

    private class Memory : PairingJournal {
        var data: ByteArray? = null
        var created = {}
        var writing: (ByteArray) -> Unit = {}
        var written: (ByteArray) -> Unit = {}
        var locked = false
        override fun read() = data?.copyOf()
        override fun create(data: ByteArray) {
            check(this.data == null)
            this.data = data.copyOf()
            created()
        }
        override fun update(data: ByteArray) {
            check(this.data != null)
            writing(data)
            this.data = data.copyOf()
            written(data)
        }
        override fun revoke() { check(!locked); data = null }
    }

    private val files = mutableMapOf<String, Memory>()
    private fun open(name: String) = files.getOrPut(name) { Memory() }
    private fun restart() = PairingIndex(slot, ::open)
    private val index = restart().apply { bind(old) }
    init { open(old).create(history) }

    private class Session(val storage: (String) -> PairingJournal, val journal: PairingJournal) : AutoCloseable {
        var closed = false
        override fun close() { closed = true }
    }

    private fun link(attempt: PairingAttempt = PairingAttempt(), name: String = next, authorize: () -> Unit = {}) =
        index.enrol(old, attempt) { storage ->
            val journal = storage(name)
            journal.create(byteArrayOf(0))
            authorize()
            journal.update(authorized)
            Session(storage, journal)
        }

    private fun unchanged() {
        assertEquals(old, restart().current())
        assertArrayEquals(history, open(old).read())
        assertNull(open(next).read())
    }

    private class Interrupted : Error()

    private fun firstPairing() = restart().enrol(null, PairingAttempt()) { storage ->
        val journal = storage(next)
        journal.create(authorized)
        Session(storage, journal)
    }

    @Test fun firstPairingCanRetryAfterInterruptedCreation() {
        files.clear()
        open(next).created = { throw Interrupted() }
        assertThrows(Interrupted::class.java) { firstPairing() }
        assertNotNull(open(slot).read())
        open(next).created = {}
        assertNull(restart().current())
        assertNull(open(next).read())
        assertNull(restart().current())
        firstPairing()
        assertEquals(next, restart().current())
        assertArrayEquals(authorized, open(next).read())
    }

    @Test fun unindexedAndMismatchedJournalsAreNotOursToErase() {
        files.clear()
        open(next).create(history)
        assertThrows(IllegalStateException::class.java) { firstPairing() }
        assertNull(open(slot).read())
        assertArrayEquals(history, open(next).read())
        files.clear()
        open(next).created = { throw Interrupted() }
        assertThrows(Interrupted::class.java) { firstPairing() }
        open(next).update(history)
        assertThrows(IllegalStateException::class.java) { restart().current() }
        assertArrayEquals(history, open(next).read())
    }

    @Test fun cancelAndAuthorizationFailureKeepHistory() {
        val attempt = PairingAttempt()
        assertThrows(IllegalStateException::class.java) { link(attempt) { attempt.cancel() } }
        assertThrows(IllegalStateException::class.java) { link { error("authorization failed") } }
        assertThrows(IllegalStateException::class.java) { link(name = old) }
        assertThrows(IllegalStateException::class.java) { link(name = slot) }
        unchanged()
    }

    @Test fun cancelDuringCandidateWriteAndFailedIndexSwitchKeepPrevious() {
        val attempt = PairingAttempt()
        open(next).created = { attempt.cancel() }
        assertThrows(IllegalStateException::class.java) { link(attempt) }
        unchanged()
        open(next).created = {}
        open(slot).writing = { if (it[0] == 0xcd.toByte()) error("full") }
        assertThrows(IllegalStateException::class.java) { link() }
        unchanged()
    }

    @Test fun commitSurvivesDismissalAndLateVerificationError() {
        val attempt = PairingAttempt()
        open(slot).written = {
            if (it[0] == 0xcd.toByte() && it.size == 32) {
                attempt.cancel()
                error("after rename")
            }
        }
        val session = link(attempt)
        assertFalse(session.closed)
        assertEquals(next, restart().current())
        assertNull(open(old).read())
        assertArrayEquals(authorized, session.journal.read())
        session.journal.update(history)
        assertArrayEquals(history, session.storage(next).read())
        session.storage(next).update(authorized)
        assertArrayEquals(authorized, session.journal.read())
    }

    @Test fun cleanupCanRetryWithoutHidingTheAuthorizedChannel() {
        open(old).locked = true
        link()
        assertEquals(next, restart().current())
        assertArrayEquals(authorized, open(next).read())
        assertEquals(32, open(slot).read()!!.size)
        open(old).locked = false
        assertEquals(next, restart().current())
        assertNull(open(old).read())
        assertEquals(16, open(slot).read()!!.size)
        assertThrows(IllegalStateException::class.java) { link(name = "de".repeat(16)) }
        assertArrayEquals(authorized, open(next).read())
    }

    @Test fun anExistingUnrelatedJournalIsNeverOverwrittenOrDeleted() {
        open(next).create(history)
        assertThrows(IllegalStateException::class.java) { link() }
        assertEquals(old, restart().current())
        assertArrayEquals(history, open(next).read())
    }
}
