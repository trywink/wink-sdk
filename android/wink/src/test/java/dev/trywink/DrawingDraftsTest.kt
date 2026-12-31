package dev.trywink

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DrawingDraftsTest {
    @get:Rule val folder = TemporaryFolder()
    private val channel = DraftScope("one")
    private val store = DraftStore<String, String>().apply { select(channel) }
    private fun reopen() = DrawingDrafts<String, String>(folder.root,
        { image, output -> output.writeUTF(image) }, { it.readUTF() })

    @Test fun resumingSwapsTheWholeCardAndNeverTakesAnotherThreadsInk() {
        val notes = Recordings(voice = Clip(byteArrayOf(1, 2), 128))
        store.current.apply {
            text = "first"
            photo = "still"
            media = notes
            paths.add("stroke")
        }
        assertTrue(reopen().park(store, "A"))
        assertTrue(store.current.paths.isEmpty())
        assertNull(store.current.media)
        val first = reopen().list(channel).single()
        assertFalse(reopen().resume(first, store, "B"))
        store.current.text = "next"
        store.current.paths.add("in progress")
        assertFalse(reopen().resume(first, store, "A"))
        store.current.paths.clear()
        assertTrue(reopen().resume(first, store, "A"))
        assertEquals("first", store.current.text)
        assertEquals("still", store.current.photo)
        assertArrayEquals(notes.voice!!.bytes, store.current.media!!.voice!!.bytes)
        assertFalse(reopen().resume(first, store, "A"))
        assertEquals(setOf("first", "next"), reopen().list(channel).map { it.text }.toSet())
        store.current.text = "unsaved edit"
        store.clear()
        store.select(channel)
        assertTrue(reopen().resume(first, store, "A"))
        assertEquals("first", store.current.text)
        store.current.text = "saved edit"
        assertTrue(reopen().park(store, "A"))
        assertFalse(reopen().discard(first))
        assertEquals(setOf("saved edit", "next"), reopen().list(channel).map { it.text }.toSet())
    }

    @Test fun questionAndChannelStayBoundEvenAcrossRestartAndRevocation() {
        val prompt = DraftScope("one", "A", "question")
        store.select(prompt)
        store.current.text = "private"
        assertFalse(reopen().park(store, "B"))
        assertEquals("private", store.current.text)
        assertTrue(reopen().park(store, null))
        val card = reopen().list(prompt).single()
        assertEquals("A", card.root)
        assertFalse(reopen().resume(card, store, "B"))
        store.select(prompt.copy(question = "other"))
        assertFalse(reopen().resume(card, store, "A"))
        val other = DraftScope("two")
        assertTrue(reopen().list(other).isEmpty())
        store.select(other)
        store.current.text = "second"
        assertTrue(reopen().park(store, null))
        assertTrue(reopen().revoke("one"))
        assertTrue(reopen().list(prompt).isEmpty())
        assertEquals("second", reopen().list(other).single().text)
    }

    @Test fun interruptedRemovalIsRetriedWithoutRestoringTheCard() {
        store.current.text = "sent"
        assertTrue(reopen().park(store, null))
        val card = reopen().list(channel).single()
        val removed = java.io.File(card.file.parentFile, "${card.file.nameWithoutExtension}.removed")
        assertTrue(card.file.renameTo(removed))
        assertTrue(reopen().list(channel).isEmpty())
        assertFalse(removed.exists())
        assertTrue(reopen().discard(card))
    }

    @Test fun failedReplacementKeepsBothCardsAndNoPartialFiles() {
        store.current.text = "existing"
        assertTrue(reopen().park(store, null))
        val card = reopen().list(channel).single()
        store.current.photo = "unsaved"
        val broken = DrawingDrafts<String, String>(folder.root, { _, _ -> error("full") }, { it.readUTF() })
        assertFalse(broken.resume(card, store, null))
        assertEquals("unsaved", store.current.photo)
        assertEquals(card, reopen().list(channel).single())
        assertEquals(1, folder.root.walk().count { it.isFile })
    }
}
