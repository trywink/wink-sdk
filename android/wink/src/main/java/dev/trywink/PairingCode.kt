package dev.trywink

/** One edit at a time, with the same delay and paste rules as iOS. */
internal class PairingCode {
    var digits = ""
        private set
    private var ignoreUntil = 0L
    private var pending: Long? = null

    fun change(text: String, now: Long): Boolean {
        val next = edit(text)
        if (next?.length == 1 && now < ignoreUntil) return false
        ignoreUntil = if (next == null && digits.length == 6) now + 1000 else 0
        digits = next.orEmpty()
        pending = if (digits.length == 6) now + 1000 else null
        return next != null
    }

    fun ready(now: Long): String? {
        if (now < (pending ?: return null)) return null
        pending = null
        return digits
    }

    companion object {
        fun edit(text: String): String? {
            if (text.length > 64 || text.encodeToByteArray().size > 64) return null
            val result = StringBuilder()
            var separator = false
            for (point in text.trim().codePoints().toArray()) {
                if (Character.isWhitespace(point) || Character.isSpaceChar(point) || point == '-'.code || point == '•'.code) {
                    separator = true
                    continue
                }
                if ((separator && result.length != 3) || result.length == 6 || !Character.isDigit(point)) return null
                result.append(Character.digit(point, 10))
                separator = false
            }
            return result.toString()
        }
    }
}
