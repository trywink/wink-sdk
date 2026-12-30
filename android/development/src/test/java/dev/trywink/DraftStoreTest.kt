package dev.trywink

import org.junit.Assert.*
import org.junit.Test

class DraftStoreTest {
    private val store = DraftStore<Any, String>()
    private val general = DraftScope("one")
    private val prompt = DraftScope("one", "thread", "question")

    @Test fun recordingBoundsKeepAspectAndReserveAudioPadding() {
        assertEquals(1206 to 720, Recording.size(2800, 1669))
        assertEquals(720 to 1206, Recording.size(1669, 2800))
        assertEquals(1280 to 640, Recording.size(2560, 1280))
        assertEquals(318 to 566, Recording.size(319, 567))
        assertTrue((Recording.MAX_PCM_BLOCKS + 3) * 64 <= 60000)
    }

    @Test fun recordingsStayBoundToTheirDraftAndAreDiscardedOnPause() {
        store.select(general)
        val media = Recordings(Clip(byteArrayOf(1), 100), Clip(byteArrayOf(2), 128))
        store.current.media = media
        store.select(prompt)
        assertNull(store.current.media)
        val response = store.current.apply { this.media = media }
        store.select(general)
        assertNull(response.media)
        assertSame(media, store.current.media)
        store.clear()
        assertNull(store.current.media)
    }

    @Test fun pendingQuestionCannotMasqueradeAsNewInstruction() {
        store.select(prompt)
        val image = Any()
        store.current.apply { text = "Answer"; photo = image }
        for (state in Delivery.State.entries) {
            assertEquals(state == Delivery.State.ASKING, prompt.canEdit(state))
            assertEquals(state != Delivery.State.ASKING, general.canEdit(state))
            store.select(prompt)
            assertSame(image, store.current.photo)
        }
        store.select(general)
        assertNull(store.current.photo)
    }

    @Test fun switchingToQuestionCannotAttachGeneralDraft() {
        store.select(general)
        val image = Any()
        store.current.apply { text = "Private"; photo = image; paths.add("mark") }
        store.select(prompt)
        assertEquals("", store.current.text)
        assertNull(store.current.photo)
        assertTrue(store.current.paths.isEmpty())
        val response = store.current.apply { text = "Answer"; photo = Any(); paths.add("line") }
        store.select(prompt.copy())
        assertSame(response, store.current)
        store.select(general)
        assertEquals("", response.text)
        assertNull(response.photo)
        assertTrue(response.paths.isEmpty())
        assertEquals("Private", store.current.text)
        assertSame(image, store.current.photo)
        assertEquals(listOf("mark"), store.current.paths)
    }

    @Test fun lateSaveAndDiscardAffectOnlyOriginalQuestion() {
        store.select(general)
        store.current.text = "Private"
        store.select(prompt)
        val image = Any()
        val previous = store.current.apply { text = "Answer"; photo = image }
        store.select(prompt.copy(question = "other"))
        assertNull(store.current.photo)
        store.current.apply { text = "Answer"; photo = image }
        assertFalse(previous.saved("Answer", image))
        assertSame(image, store.current.photo)
        assertFalse(store.current.saved("Answer", Any()))
        assertTrue(store.current.saved("Answer", image))
        store.current.apply { text = "Second"; photo = image; clear() }
        store.select(general)
        assertEquals("Private", store.current.text)
    }

    @Test fun channelChangesAndPausingForgetBothDrafts() {
        store.select(general)
        store.current.text = "One"
        store.select(prompt)
        store.current.text = "Two"
        store.select(prompt.copy(channel = "other"))
        assertEquals("", store.current.text)
        store.select(general)
        assertEquals("", store.current.text)
        store.current.text = "Three"
        store.select(prompt)
        store.current.photo = Any()
        store.clear()
        assertNull(store.scope)
        assertNull(store.current.photo)
        assertEquals("", store.current.text)
    }
}
