package dev.trywink

import java.text.Normalizer

internal data class DeviceNames(val account: String, val device: String, val revision: Long) {
    companion object {
        fun normalize(raw: String): String? {
            if (raw.length > 1024) return null
            val name = Normalizer.normalize(raw, Normalizer.Form.NFC)
            if (name.any { it.isISOControl() || it in "\u2028\u2029\u061c\u200e\u200f" ||
                    it in '\u202a'..'\u202e' || it in '\u2066'..'\u2069' }) return null
            val trimmed = name.trim()
            val points = trimmed.codePoints().toArray()
            if (points.size > 48 || points.any { it in 0xd800..0xdfff }) return null
            if (points.isNotEmpty() && points.all {
                    Character.getType(it) == Character.FORMAT.toInt() || Character.isWhitespace(it) ||
                        it in 0xfe00..0xfe0f || it in 0xe0100..0xe01ef
                }) return null
            return trimmed
        }
    }
}
