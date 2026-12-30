package dev.trywink

import org.junit.Assert.*
import org.junit.Test

class VoiceMeterTest {
    @Test fun contiguousWindowsMeasureSilenceAndPowerAcrossPcmBlocks() {
        val meter = VoiceMeter()
        val levels = mutableListOf<Float>()
        meter.add(ShortArray(1024), levels::add)
        assertTrue(levels.isEmpty())
        meter.add(ShortArray(256), levels::add)
        assertEquals(0.05f, levels.single())
        meter.add(ShortArray(1280) { 3277 }, levels::add)
        assertEquals(2f / 3, levels.last(), 0.001f)
        meter.add(ShortArray(2560) { Short.MIN_VALUE }, levels::add)
        assertEquals(listOf(1f, 1f), levels.takeLast(2))
    }
}
