package dev.trywink

/** A complete observation from the enrolled channel. Do not mix separate balance reports. */
internal data class WeeklyUsage(
    val media: Int, val mediaLimit: Int, val messages: Int, val limit: Int, val resetAt: Long
) {
    init {
        require(media >= 0 && mediaLimit > 0 && messages >= 0 && limit > 0)
    }

    private val left = (mediaLimit - media).coerceAtLeast(0).toLong() + (limit - messages).coerceAtLeast(0)
    private val percent = 100L * left / (mediaLimit.toLong() + limit)
    val remainingPercent = if (left > 0 && percent == 0L) "<1%" else "$percent%"
    val isLow = percent <= 20

    fun current(now: Long = System.currentTimeMillis()): Boolean =
        resetAt > now && resetAt - now in 1..604_800_000L
}
