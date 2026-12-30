package dev.trywink

/** A relay connection and signed agent attendance are independent observations. */
internal data class HostPresence(
    val connected: Boolean? = null,
    val since: Long? = null,
    private val speaksFrom: Long = Long.MIN_VALUE,
    private val attendance: Attendance? = null
) {
    data class Attendance(
        val at: Long, val heard: Long, val attended: Boolean, val echo: Boolean, val reason: String?,
        val transfer: Boolean = false
    )

    fun take(connected: Boolean, since: Long?, now: Long): HostPresence {
        val start = when {
            !connected -> now
            this.connected == true && this.since != null && this.since != since -> now - 5_000L
            else -> speaksFrom
        }
        return copy(connected = connected, since = since, speaksFrom = start)
    }

    fun hear(value: Attendance): HostPresence =
        if (attendance == null || value.at >= attendance.at) copy(attendance = value) else this

    fun supportsTransfer(now: Long = System.currentTimeMillis()): Boolean =
        signal(now)?.let { it.transfer && now - it.at in -60_000L until 86_400_000L } == true

    fun signal(now: Long = System.currentTimeMillis()): Attendance? = attendance?.takeIf {
        connected == true && it.heard >= speaksFrom && now - it.heard in 0 until 86_400_000L
    }
}
