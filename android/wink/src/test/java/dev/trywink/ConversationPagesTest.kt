package dev.trywink

import java.lang.reflect.Proxy
import org.junit.Assert.*
import org.junit.Test

class ConversationPagesTest {
    private val live = Conversation("A", "A", "")
    private var state = Delivery.State.REPLIED
    private var current: Conversation? = live
    private val history = listOf("A", "B", "C").map { id ->
        InboxEntry(id, "Reply $id", false).apply {
            threadId = id
            transcript = Conversation(id, id, "")
            result = InboxEntry.Result.REPLIED
        }
    }
    private val delivery = Proxy.newProxyInstance(Delivery::class.java.classLoader,
        arrayOf(Delivery::class.java)) { _, method, _ ->
        when (method.name) {
            "getState" -> state
            "getConversation" -> current
            "getConnectionInfo" -> null
            "getHistory" -> history
            else -> error(method.name)
        }
    } as Delivery

    @Test fun outboxRootLeavesPagerWithoutRevivingItsOlderTranscript() {
        for (next in listOf(Delivery.State.SENDING, Delivery.State.UNAVAILABLE)) {
            state = next
            assertEquals(listOf("B", "C"), delivery.pages().map { it.root })
            assertSame(live, delivery.queuedConversation("A"))
            assertNull(delivery.queuedConversation("B"))
            state = Delivery.State.WAITING
            assertEquals(listOf("A", "B", "C"), delivery.pages().map { it.root })
            assertNull(delivery.queuedConversation("A"))
        }
    }

    @Test fun removedOrRevokedConversationDoesNotGetAnOutboxFallback() {
        state = Delivery.State.REVOKED
        assertTrue(delivery.pages().isEmpty())
        assertNull(delivery.queuedConversation("A"))
        state = Delivery.State.SENDING
        current = null
        assertNull(delivery.queuedConversation("A"))
    }
}
