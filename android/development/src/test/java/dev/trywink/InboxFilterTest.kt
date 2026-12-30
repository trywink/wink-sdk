package dev.trywink

import org.junit.Assert.*
import org.junit.Test

class InboxFilterTest {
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
