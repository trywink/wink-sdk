package dev.trywink

/** Limits for one message, supplied by the relay for the current authenticated session. */
internal data class TextPolicy(val characters: Int = 280, val bytes: Int = 5000) {
    init { require(characters > 0 && bytes > 0) }

    fun accepts(value: String): Boolean {
        if (value.encodeToByteArray().size > bytes) return false
        val matcher = cluster.matcher(value)
        var left = characters
        while (matcher.find()) if (--left < 0) return false
        return true
    }

    companion object {
        val bootstrap = TextPolicy()
        private val cluster = java.util.regex.Pattern.compile("\\X")
        val current get() = Wink.delivery?.textPolicy ?: bootstrap
    }
}
