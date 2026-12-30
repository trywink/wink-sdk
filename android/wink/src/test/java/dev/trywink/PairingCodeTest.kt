package dev.trywink

import org.junit.Assert.*
import org.junit.Test

class PairingCodeTest {
    @Test fun normalizesWithoutDroppingLeadingZeros() {
        for (text in listOf("001234", " 001 • 234\n", "001-234", "٠٠١ ٢٣٤", "００１２３４", "𝟘𝟘𝟙𝟚𝟛𝟜")) {
            assertEquals("001234", PairingCode.edit(text))
        }
        assertEquals("", PairingCode.edit(" "))
        assertEquals("001", PairingCode.edit("001-"))
    }

    @Test fun rejectsComparisonNumbersAndNeverTruncates() {
        for (text in listOf("00 12 34", "0-01234", "0012345", "00123a4", "00123²", "001234\u200B",
            " ".repeat(59) + "001234", "•001234")) {
            assertNull(PairingCode.edit(text))
        }
    }

    @Test fun seventhDigitCancelsPendingSubmissionAndIgnoresTail() {
        val entry = PairingCode()
        entry.change("001234", 10)
        assertNull(entry.ready(1009))
        entry.change("0012345", 1009)
        assertNull(entry.ready(1010))
        entry.change("6", 1011)
        assertEquals("", entry.digits)
        entry.change("000012", 1012)
        assertEquals("000012", entry.ready(2012))
        assertNull(entry.ready(2013))
    }
}
