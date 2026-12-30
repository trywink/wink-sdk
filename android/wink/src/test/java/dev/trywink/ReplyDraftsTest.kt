package dev.trywink

import org.junit.Assert.*
import org.junit.Test

class ReplyDraftsTest {
    @Test fun changingThreadKeepsItsOwnDraftButChangingChannelForgetsEverything() {
        val drafts = ReplyDrafts<Any, String>()
        val channel = DraftScope("one")
        drafts.retain("one", setOf("A", "B"))
        val a = drafts.select(channel, "A").current
        a.text = "Draft A"
        val image = Any()
        a.photo = image
        a.paths.add("A")
        val b = drafts.select(channel, "B").current
        assertTrue(b.text.isEmpty())
        assertNull(b.photo)
        b.text = "Draft B"
        assertSame(a, drafts.select(channel, "A").current)
        assertSame(image, a.photo)
        assertEquals(listOf("A"), a.paths)
        drafts.retain("one", setOf("B"))
        assertTrue(a.text.isEmpty())
        assertEquals("Draft B", b.text)
        drafts.retain("two", setOf("B"))
        assertTrue(b.text.isEmpty())
        assertThrows(IllegalStateException::class.java) { drafts.select(channel, "B") }
        assertNotSame(b, drafts.select(DraftScope("two"), "B").current)
    }
}
