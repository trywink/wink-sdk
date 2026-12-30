package dev.trywink

/** A session owns its handle. Revoke removes both the snapshot and its installation key. */
internal interface PairingJournal {
    fun read(): ByteArray?
    fun create(data: ByteArray)
    fun update(data: ByteArray)
    fun revoke() { error("Journal cannot be removed") }
}

/** Replace only the exact retired snapshot that was checked under the pairing lock. */
internal interface ReplaceableJournal : PairingJournal {
    fun replace(expected: ByteArray, data: ByteArray)
}

/** Cancellation and the final handoff compete once. Never hold the UI thread across a disk write. */
internal class PairingAttempt {
    private val open = java.util.concurrent.atomic.AtomicBoolean(true)
    fun active() = open.get()
    fun cancel() { open.set(false) }
    fun commit() { check(open.compareAndSet(true, false)) }
}

/**
 * In 16/32-byte records the first ID names the active channel. A second ID is a cleanup receipt:
 * before the switch it names the candidate, afterwards it names the retired channel.
 * A restart finishes cleanup without guessing which journal won the atomic rename.
 * Without a previous channel, [1, candidate ID, SHA-256 of authorized snapshot] records intent
 * before creation. [0] means unpaired and keeps the index key intact across cleanup.
 */
internal open class PairingIndex(private val slot: String, private val open: (String) -> PairingJournal) {
    private val index = open(slot)

    private fun bytes(channel: String): ByteArray {
        require(channel.matches(Regex("[0-9a-f]{32}")) && channel != slot)
        return ByteArray(16) { channel.substring(2 * it, 2 * it + 2).toInt(16).toByte() }
    }

    private fun channel(data: ByteArray, offset: Int) =
        data.slice(offset until offset + 16).joinToString("") { "%02x".format(it) }.also { require(it != slot) }

    fun current(): String? = synchronized(lock) { restore(false) }

    private fun fingerprint(data: ByteArray) = java.security.MessageDigest.getInstance("SHA-256").digest(data)

    private fun restore(requireClean: Boolean): String? {
        val value = index.read() ?: return null
        return try {
            if (value.contentEquals(byteArrayOf(0))) return null
            if (value.size == 49 && value[0].toInt() == 1) {
                val pending = open(channel(value, 1))
                pending.read()?.let { data ->
                    try {
                        // Never infer ownership from an ID alone, even if an old file reappears.
                        check(fingerprint(data).contentEquals(value.copyOfRange(17, 49)))
                        pending.revoke()
                    } finally { data.fill(0) }
                }
                index.update(byteArrayOf(0))
                return null
            }
            require(value.size == 16 || value.size == 32)
            val active = channel(value, 0)
            if (value.size == 32) {
                val retired = channel(value, 16)
                require(active != retired)
                try { clean(active, retired) } catch (failure: Exception) {
                    // A cleanup error must not hide the active channel or lose the receipt.
                    if (requireClean) throw failure
                }
            }
            active
        } finally { value.fill(0) }
    }

    protected open fun canReplace(channel: String, saved: ByteArray, candidate: ByteArray) = false

    private fun initialize(value: ByteArray) {
        val existing = index.read()
        if (existing == null) index.create(value) else {
            check(existing.contentEquals(byteArrayOf(0)))
            index.update(value)
        }
    }

    fun bind(channel: String) = synchronized(lock) {
        val value = bytes(channel)
        try { initialize(value) } finally { value.fill(0) }
    }

    private fun clean(active: String, retired: String) {
        open(retired).revoke()
        val value = bytes(active)
        try { index.update(value) } finally { value.fill(0) }
    }

    // Before authorization every write, including a refusal, belongs to the candidate alone.
    private class Candidate : PairingJournal {
        private var staged: ByteArray? = null
        var live: PairingJournal? = null
        override fun read() = if (live == null) staged?.copyOf() else live?.read()
        override fun create(data: ByteArray) {
            check(staged == null && live == null)
            staged = data.copyOf()
        }
        override fun update(data: ByteArray) {
            live?.let { it.update(data); return }
            checkNotNull(staged).fill(0)
            staged = data.copyOf()
        }
        fun erase() { staged?.fill(0); staged = null }
    }

    fun <T : AutoCloseable> enrol(previous: String?, attempt: PairingAttempt,
        authorize: ((String) -> PairingJournal) -> T): T {
        val candidate = Candidate()
        var name: String? = null
        try {
            check(attempt.active())
            val session = authorize { id ->
                if (candidate.live != null) open(id) else {
                    check(attempt.active() && name == null && id != slot)
                    name = id
                    candidate
                }
            }
            try {
                synchronized(lock) {
                    check(attempt.active() && restore(true) == previous)
                    val next = checkNotNull(name)
                    val journal = open(next)
                    val data = checkNotNull(candidate.read())
                    try {
                        if (next == previous) {
                            check(journal is ReplaceableJournal)
                            val saved = checkNotNull(journal.read())
                            try {
                                check(canReplace(next, saved, data))
                                attempt.commit()
                                try { journal.replace(saved, data) } catch (failure: Exception) {
                                    // Verification may have failed after the atomic rename.
                                    val actual = journal.read()
                                    try { if (actual == null || !actual.contentEquals(data)) throw failure }
                                    finally { actual?.fill(0) }
                                }
                            } finally { saved.fill(0) }
                            candidate.live = journal
                            return session
                        }
                        check(journal.read()?.also { it.fill(0) } == null)
                        if (previous == null) initialize(byteArrayOf(1) + bytes(next) + fingerprint(data))
                        else index.update(bytes(previous) + bytes(next))
                        val value = if (previous == null) bytes(next) else bytes(next) + bytes(previous)
                        try {
                            journal.create(data)
                            attempt.commit()
                            index.update(value)
                        } catch (failure: Exception) {
                            // AtomicFile can report an error after the rename. Only the index decides.
                            val actual = index.read()
                            try {
                                if (actual?.contentEquals(value) != true) {
                                    restore(false)
                                    throw failure
                                }
                            } finally { actual?.fill(0) }
                        } finally { value.fill(0) }
                        candidate.live = journal
                        if (previous != null) {
                            try { clean(next, previous) } catch (_: Exception) {
                                // Already committed. The cleanup receipt remains for the next restore.
                            }
                        }
                    } finally { data.fill(0) }
                }
                return session
            } catch (failure: Exception) {
                session.close()
                throw failure
            }
        } finally { candidate.erase() }
    }

    private companion object { val lock = Any() }
}
