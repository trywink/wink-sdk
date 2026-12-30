package dev.trywink

import org.junit.Assert.*
import org.junit.Test

class DeviceNamesTest {
    @Test fun normalizationAndBounds() {
        assertEquals("Demo Ñ", DeviceNames.normalize(" Demo N\u0303 "))
        assertEquals("", DeviceNames.normalize("   "))
        val label = "🔵".repeat(48)
        assertEquals(label, DeviceNames.normalize(label))
        for (invalid in listOf(label + "a", "a\nb", "\u200d", "x\u202ey", "\ud800", "x\u0000")) {
            assertNull(DeviceNames.normalize(invalid))
        }
    }
}
