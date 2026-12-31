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

/** A display-only summary. It cannot be used to authorize a test, attachment or transfer. */
internal enum class LastHost {
    OFFLINE, CONNECTED, READY, ECHO, QUIET;

    companion object {
        fun from(host: HostPresence, now: Long): LastHost? {
            when (host.connected) {
                null -> return null
                false -> return OFFLINE
                true -> Unit
            }
            val signal = host.signal(now) ?: return CONNECTED
            return when {
                signal.attended -> READY
                signal.echo -> ECHO
                else -> QUIET
            }
        }
    }
}

/** One optional, encrypted display record per endpoint. Never modify the pairing journal. */
internal class ConnectionHistory(channel: String, device: String, private val open: () -> PairingJournal) {
    private val binding = java.security.MessageDigest.getInstance("SHA-256")
        .digest("$channel/$device".encodeToByteArray())
    private var stored = false
    @Volatile var last: LastHost? = null
        private set
    @Volatile var at = 0L
        private set

    init {
        try {
            open().read()?.let { bytes ->
                stored = true
                if (bytes.size == binding.size + 9 && bytes.copyOf(binding.size).contentEquals(binding)) {
                    val record = java.nio.ByteBuffer.wrap(bytes, binding.size, 9)
                    val time = record.long
                    if (time > 0) {
                        last = LastHost.entries[record.get().toInt()]
                        at = time
                    }
                }
            }
        } catch (_: Exception) { /* A missing display record never blocks restoration. */ }
    }

    fun remember(host: HostPresence, now: Long) {
        val value = LastHost.from(host, now) ?: return
        if (value == last && now - at in 0 until 60_000L) return
        last = value
        at = now
        val bytes = java.nio.ByteBuffer.allocate(binding.size + 9).put(binding).putLong(now)
            .put(value.ordinal.toByte()).array()
        try {
            if (stored) open().update(bytes) else open().create(bytes)
            stored = true
        } catch (_: Exception) { /* A display cache failure must not affect delivery. */ }
    }
}
