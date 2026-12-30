package dev.trywink

import org.junit.Assert.*
import org.junit.Test

class ChoicePromptTest {
    private val open = ChoicePrompt("Colour", "Pick colours", listOf("Blue", "Rose", "Green"), true, 0, false)

    @Test fun laterMessageClosesQuestionEvenWithoutAnExplicitAnswer() {
        val question = "20261226T235959Z-0010"
        assertFalse(ChoicePrompt.superseded(question, null, null))
        assertFalse(ChoicePrompt.superseded(question, question, null))
        assertFalse(ChoicePrompt.superseded(question, "20261226T235959Z-000f", "other"))
        assertTrue(ChoicePrompt.superseded(question, "20261226T235959Z-000f", question))
        assertTrue(ChoicePrompt.superseded(question, "20261226T235959Z-0011", null))
        assertTrue(ChoicePrompt.superseded(question, "20261227T000000Z-0000", null))
    }

    @Test fun limitedPlanRestoresTheSameSelectionWhenItFitsAgain() {
        val selected = open.copy(mask = 5)
        val ordinary = TextPolicy()
        assertTrue(selected.canAnswerWith(ordinary))
        assertFalse(selected.canAnswerWith(TextPolicy(8, 5000)))
        assertFalse(selected.canAnswerWith(TextPolicy(280, 10)))
        assertEquals(5, selected.mask)
        assertTrue(selected.canAnswerWith(ordinary))
    }

    @Test fun orderIsStableAndTogglingTwiceCancels() {
        assertFalse(open.canAnswer)
        val selected = open.toggled(2).toggled(1).toggled(0).toggled(1)
        assertTrue(selected.canAnswer)
        assertEquals("Blue, Green", selected.picked)
        assertEquals(5, selected.mask)
        assertEquals(open, selected.toggled(2).toggled(0))
    }

    @Test fun invalidChangesAndRepeatSubmissionsAreUnavailable() {
        val resolved = open.copy(mask = 5, resolved = true)
        assertFalse(resolved.canAnswer)
        assertThrows(IllegalArgumentException::class.java) { resolved.toggled(1) }
        assertThrows(IllegalArgumentException::class.java) { open.copy(mask = 8) }
        assertThrows(IllegalArgumentException::class.java) { open.copy(multiple = false, mask = 3) }
        assertThrows(IllegalArgumentException::class.java) { open.toggled(-1) }
        assertThrows(IllegalArgumentException::class.java) { open.toggled(3) }
        assertFalse(open.copy(options = listOf("a".repeat(2500), "b".repeat(2500)), mask = 3).canAnswer)
    }
}
