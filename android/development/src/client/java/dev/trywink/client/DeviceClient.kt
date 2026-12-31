package dev.trywink.client

import dev.trywink.DeviceNames
import dev.trywink.HostPresence
import dev.trywink.WeeklyUsage
import dev.trywink.InboxEntry.Result as HistoryResult
import dev.trywink.InboxEntry.ParallelState
import dev.trywink.client.InboxLog.Progress
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.nio.ByteBuffer
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Base64
import javax.crypto.Cipher
import org.bouncycastle.util.encoders.Base32
import org.bouncycastle.util.encoders.Hex

/** One authenticated channel, opened explicitly by the current application. */
internal class DeviceClient(private val relay: RelayOrigin, private val storage: (String) -> DeviceJournal) {
    class Suspended(val until: Long) : Exception()
    private class Revoked : Exception()
    @Volatile var revoked = false
        private set
    @Volatile var blockedUntil = 0L
        private set
    private var explicitCheck = false

    private fun checkAvailable() {
        if (revoked) throw Revoked()
        if (!explicitCheck && System.currentTimeMillis() < blockedUntil) throw Suspended(blockedUntil)
    }

    /** Only a deliberate user action may check for an early lift. Never resume a task here. */
    fun refreshAccess() {
        explicitCheck = true
        try {
            if (token == null || blockedUntil == dev.trywink.UPDATE_NEEDED) authorize()
            val report = try {
                takeHost(request("usage?include=state").json())
            } catch (_: NoWeeklyQuota) {
                null
            }
            inbox.replaceUsage(report)
            blockedUntil = 0
            save()
        } finally { explicitCheck = false }
    }

    @Volatile var textPolicy = dev.trywink.TextPolicy.bootstrap
        private set
    private var mediaPolicy = MediaUpload.Policy()
    private var uploadEnvelope = 0
    private var wire = SealedSession()
    private lateinit var journal: DeviceJournal
    private var inbox = InboxLog()
    val entries get() = inbox.entries

    // The active conversation already displays its question, choices and messages.
    // Preserve every original row in the journal and in the read-only archive.
    val listedEntries get(): List<dev.trywink.InboxEntry> {
        val rows = entries
        val current = conversation ?: return rows
        if (rows.firstOrNull()?.threadId != current.root) return rows
        return rows.filterIndexed { index, item -> index == 0 || item.threadId != current.root }
    }

    fun resolve(entry: dev.trywink.InboxEntry) {
        if (revoked || !entry.followUp || entries.none { it === entry }) return
        entry.followUp = false
        try { save() } catch (failure: Exception) {
            entry.followUp = true
            throw failure
        }
    }
    val hasUnavailableTask get() = waitingFor != null || hasUpload || hasChange || asking
    val parallel get() = inbox.parallel?.let { task ->
        // Only envelopes already authenticated by open() enter this journal. A final receipt
        // has class 2, phase 2 and its signed "about" field identifies the secondary task.
        val finished = inbox.buffered.any { wire ->
            wire.size >= 4917 && wire[6].toInt() == 2 && wire[7].toInt() == 2 &&
                wire.sliceAt(45, 21).contentEquals(task.sealed.sliceAt(24, 21))
        }
        val phase = when {
            finished -> ParallelState.FINISHED
            task.accepted || inbox.buffered.isNotEmpty() -> ParallelState.ACTIVE
            else -> ParallelState.QUEUED
        }
        val label = when (phase) {
            ParallelState.FINISHED -> "Response received"
            ParallelState.ACTIVE -> "Waiting for a reply"
            ParallelState.QUEUED -> "To send"
        }
        dev.trywink.InboxEntry(task.text, label, false).also { it.parallelState = phase }
    }
    val canQueue get() = pendingId != null && !isFollowUp && prompt == null && !inbox.continuing &&
        inbox.parallel == null && inbox.buffered.isEmpty() && !hasChange && inbox.awaitingRoot == null
    val needsParallelRetry get() = inbox.parallel?.accepted == false
    val hasChange get() = inbox.change != null
    val waitingFor get() = pendingId ?: inbox.awaitingRoot
    val received get() = inbox.progress in setOf(Progress.RECEIVED, Progress.WORKING)
    // A correction has its own receipt. Until the original finishes it still owns any later cancellation.
    private val correctedRoot get() = progress == Progress.CORRECTION_SENT && pendingId == null &&
        inbox.awaitingRoot != null && inbox.awaitingRoot == inbox.rootId
    val acceptsFollowUp get() = inbox.parallel == null && (received || correctedRoot) && prompt == null && !inbox.continuing
    val canResend get() = inbox.progress == Progress.FAILED && inbox.retryOf != null && pending.isEmpty() && prompt == null
    val progress get() = inbox.progress
    private val isFollowUp get() = progress in setOf(Progress.CANCELLING, Progress.CORRECTING)
    val withdrawable get() = inbox.parallel == null && !inbox.continuing && progress == Progress.NONE && pending.size >= 4917 && prompt == null && !hasChange
    val editable get() = withdrawable && pending[99].toInt() == 0
    private var upload: MediaUpload.Upload? = null
    val hasUpload get() = upload != null && pending.isEmpty() && inbox.progress == Progress.NONE
    private var pending = byteArrayOf()
    val pendingId: String? get() = if (pending.isEmpty()) null else pending.sliceAt(24, 21).decodeToString()
    private var prompt: JsonObject? = null
    val notes get() = inbox.notes.toMap()
    val conversation get() = inbox.rootId?.takeIf {
        ((inbox.notes.isNotEmpty() || received) && !inbox.continuing && waitingFor == inbox.rootId) || asking || (waitingFor == null && !hasUpload &&
            (inbox.progress == Progress.NONE || inbox.resumableCancellation) && answer.isNotEmpty())
    }?.let { dev.trywink.Conversation(it, inbox.rootText, inbox.lastMessage, notes) }
    val choice: dev.trywink.ChoicePrompt? get() {
        val row = prompt ?: inbox.resolvedPrompt.takeIf { it.isNotEmpty() }?.json()?.also(::validatePrompt) ?: return null
        return dev.trywink.ChoicePrompt(row.get("header")?.asString.orEmpty(), row["text"].asString,
            row.getAsJsonArray("options").map { it.asString }, row.get("multiple")?.asBoolean == true,
            inbox.selection, prompt == null)
    }
    val options: List<String> get() = prompt?.getAsJsonArray("options")?.map { it.asString }.orEmpty()
    val asking get() = prompt != null && pending.isEmpty() && !hasUpload
    val draftScope get() = dev.trywink.DraftScope(channelId, thread, prompt?.get("id")?.asString)
    private val thread get() = prompt?.get("thread")?.asString
    var question = ""
        private set
    var answer = ""
        private set

    private fun save(first: Boolean = false) {
        val identity = wire.snapshot()
        val attachment = upload?.encode() ?: byteArrayOf()
        val snapshot = try {
            DeviceSnapshot(relay.port, channel, signing, receiving, identity, cursor, pending, question, answer,
                prompt?.toString()?.encodeToByteArray() ?: byteArrayOf(), attachment, inbox.encode(), textPolicy, blockedUntil, revoked).encode()
        } finally { identity.fill(0); attachment.fill(0) }
        try {
            if (first) journal.create(snapshot) else journal.update(snapshot)
        } finally { snapshot.fill(0) }
    }

    /** Reopen only the durable state. An interrupted write must never lead to a new instruction. */
    fun recover(active: () -> Boolean = { true }, expectDuplicate: Boolean = false): DeviceClient {
        if (revoked) throw Revoked()
        val savedChannel = channelId
        return try {
            DeviceClient(relay, storage).apply {
                restore(savedChannel)
                connectionHistory = this@DeviceClient.connectionHistory
                hostPresence = this@DeviceClient.hostPresence
                authorize(active)
                check(active())
                when {
                    needsParallelRetry -> postParallel()
                    hasChange -> {
                        check(!expectDuplicate)
                        applyChange()
                    }
                    hasUpload -> {
                        check(!expectDuplicate)
                        finishSend(question, null)
                    }
                    pendingId != null && !received -> retry(expectDuplicate)
                    else -> check(!expectDuplicate)
                }
            }
        } catch (failure: Revoked) {
            // The replacement owns the latest journal. Do not overwrite it with an older snapshot.
            retire()
            throw failure
        } catch (block: Suspended) {
            // The replacement already persisted the gate. Keep the visible exchange in sync.
            blockedUntil = block.until
            throw block
        }
    }

    fun restore(channelId: String) {
        require(channelId.matches(Regex("[0-9a-f]{32}")) && !::journal.isInitialized)
        journal = storage(channelId)
        val bytes = checkNotNull(journal.read())
        val state = try { DeviceSnapshot.decode(bytes, relay.port, Hex.decode(channelId)) } finally { bytes.fill(0) }
        wire = try { SealedSession(state.identity) } finally { state.identity.fill(0) }
        channel = state.channel
        signing = state.signing
        receiving = state.receiving
        host = sha(signing).copyOf(16)
        base = origin + "/v2/channels/" + channelId + "/"
        cursor = state.cursor
        textPolicy = state.policy
        blockedUntil = state.blockedUntil
        revoked = state.revoked
        pending = state.pending
        inbox = InboxLog.decode(state.inbox)
        inbox.change?.let { change ->
            require(pendingId != null)
            if (!change.withdraw) {
                require(change.replacement.copyOfRange(8, 66).contentEquals(pending.copyOfRange(8, 66)))
                wire.verify("envelope", change.replacement, wire.keys.copyOf(1984))
            }
        }
        if (state.upload.isNotEmpty()) {
            upload = try { MediaUpload.restore(state.upload) } finally { state.upload.fill(0) }
            if (pending.isNotEmpty()) {
                val files = checkNotNull(upload).parts()
                require(pending[99].toInt() == files.size)
                files.forEachIndexed { index, file ->
                    require(file.reservationId == hex(pending.sliceAt(100 + index * 25, 16)))
                }
            }
        }
        question = state.question
        answer = state.answer
        prompt = if (state.prompt.isEmpty()) null else state.prompt.json().also(::validatePrompt)
        require(inbox.resolvedPrompt.isEmpty() || prompt == null)
        require(choice != null || inbox.selection == 0)
        if (pending.isNotEmpty()) {
            if (inbox.continuing) require(prompt == null && inbox.rootId == pending.sliceAt(45, 21).decodeToString())
            thread?.let { require(pending.sliceAt(45, 21).decodeToString() == it) }
            require(pending.sliceAt(8, 16).contentEquals(channel) && pending.sliceAt(66, 16).contentEquals(wire.kid))
            wire.verify("envelope", pending, wire.keys.copyOf(1984))
        }
    }

    private val origin = relay.value
    private lateinit var base: String
    private lateinit var channel: ByteArray
    val channelId: String get() = hex(channel)
    val diagnosticId: String get() = hex(wire.kid)
    val usage get() = inbox.usage?.takeIf { !revoked && it.current() && blockedUntil != Long.MAX_VALUE }

    var connectionHistory: dev.trywink.ConnectionHistory? = null
    @Volatile var hostPresence = HostPresence()
        private set
    @Volatile private var touched = 0L
    val checkedAt get() = maxOf(touched, inbox.checkedAt)
    val online get() = !revoked && blockedUntil == 0L && System.currentTimeMillis() - touched in 0 until 180_000
    val verified get() = hostPresence.signal() != null
    val canTest get() = hostPresence.signal()?.echo == true && waitingFor == null && !asking && !hasUpload &&
        !hasChange && blockedUntil == 0L && textPolicy.accepts("Wink test " + "0".repeat(36))

    private fun presence(row: JsonObject) {
        val at = Instant.parse(row["at"].asString).toEpochMilli()
        require(at > 0 && at <= System.currentTimeMillis() + 60_000)
        require(row.getAsJsonPrimitive("attended").isBoolean)
        val handles = row.getAsJsonObject("handles")
        require(listOf("captures", "voice", "recordings").all { handles.getAsJsonPrimitive(it).isBoolean })
        val attended = row["attended"].asBoolean
        val echo = !attended && row["agent"]?.takeUnless { it.isJsonNull }?.asString == "Echo"
        val reason = row["reason"]?.takeUnless { it.isJsonNull }?.asString?.takeIf { it.isNotBlank() }
        val transfer = handles["winkTransfer"]?.let {
            it.isJsonPrimitive && it.asJsonPrimitive.isNumber && it.asString == "1"
        } == true
        hostPresence = hostPresence.hear(HostPresence.Attendance(at, System.currentTimeMillis(), attended, echo, reason, transfer))
        connectionHistory?.remember(hostPresence, System.currentTimeMillis())
    }

    private fun takeHost(page: JsonObject): JsonObject {
        val fact = page["host"]?.takeUnless { it.isJsonNull }?.asJsonObject ?: return page
        val connected = fact.getAsJsonPrimitive("connected")
        require(connected.isBoolean)
        val since = fact["since"]?.takeUnless { it.isJsonNull }?.let {
            require(it.isJsonPrimitive && it.asJsonPrimitive.isNumber)
            it.asBigDecimal.longValueExact().also { millis -> require(millis >= 0L) }
        }
        hostPresence = hostPresence.take(connected.asBoolean, since, System.currentTimeMillis())
        connectionHistory?.remember(hostPresence, System.currentTimeMillis())
        return page
    }

    private fun envelopes(): JsonArray {
        val page = takeHost(request("envelopes?after=" + cursor).json())
        return unreadEnvelopes(page.getAsJsonArray("envelopes"), cursor)
    }

    /** Consume only the leading signed presence records. Leave other mail for its task. */
    fun refreshPresence() {
        val batch = envelopes()
        var upTo = cursor
        for (item in batch) {
            val row = item.asJsonObject
            val n = row["n"].asLong
            require(n > upTo)
            val envelope = row["envelope"].asString.decode()
            if (envelope.getOrNull(6)?.toInt() != 4) break
            presence(open("", null, envelope))
            upTo = n
        }
        if (upTo > cursor) {
            cursor = upTo
            save()
            acknowledge(upTo)
        }
    }

    fun roundTrip(): Boolean {
        check(canTest)
        val probe = "Wink test " + java.util.UUID.randomUUID().toString()
        // A probe never replaces the current draft, task, retry record or attachment.
        val sealed = sealTask(probe, null, null, diagnostic = true)
        val id = sealed.sliceAt(24, 21).decodeToString()
        check(id !in inbox.diagnostics && id != inbox.rootId && !inbox.completed(id))
        inbox.diagnostics.add(0, id)
        if (inbox.diagnostics.size > 16) inbox.diagnostics.removeAt(16)
        save()
        acceptPost(id, request("envelopes", 201, sealed, renewalText = probe))
        var matched = false
        var done = false
        repeat(15) {
            Thread.sleep(1000)
            val rows = envelopes()
            var upTo = cursor
            for (row in rows) {
                val n = row.asJsonObject["n"].asLong
                require(n > upTo)
                val envelope = row.asJsonObject["envelope"].asString.decode()
                val opened = open(id, null, envelope)
                when (envelope[6].toInt()) {
                    4 -> presence(opened)
                    3 -> {
                        val owner = opened["about"].asString
                        require(owner in inbox.diagnostics && opened["kind"].asString == "reply")
                        if (owner == id) matched = opened["text"].asString == "Echo " + probe
                    }
                    2 -> {
                        val owner = opened["id"].asString
                        require(owner in inbox.diagnostics)
                        if (owner == id) done = opened["state"].asString == "done"
                    }
                }
                upTo = n
            }
            if (upTo > cursor) {
                cursor = upTo
                save()
                acknowledge(upTo)
            }
            if (matched && done) return true
        }
        return false
    }
    private lateinit var signing: ByteArray
    private lateinit var receiving: ByteArray
    private lateinit var host: ByteArray
    private var token: String? = null
    private var cursor = 0L
    private val format = byteArrayOf(1, 1)
    private fun ByteArray.sliceAt(start: Int, size: Int) = copyOfRange(start, start + size)
    private fun ByteArray.json() = JsonParser.parseString(decodeToString(throwOnInvalidSequence = true)).asJsonObject
    private fun String.decode() = Base64.getUrlDecoder().decode(this)
    private fun hex(bytes: ByteArray) = Hex.toHexString(bytes)

    class Conflict : Exception()

    fun names(edit: String? = null, revision: Long = 0): DeviceNames {
        val normalized = edit?.let { requireNotNull(DeviceNames.normalize(it)) }
        val device = hex(wire.kid)
        val change = normalized?.let {
            require(revision >= 0)
            JsonObject().apply {
                addProperty("device", device)
                addProperty("revision", revision)
                addProperty("alias", it)
            }.toString().encodeToByteArray()
        }
        val reply = request("aliases", body = change).json()
        require(reply["channel"].asString == channelId)
        val account = reply.getAsJsonObject("account")
        val own = reply.getAsJsonArray("devices").single().asJsonObject
        require(!account.has("id") && own["id"].asString == device)
        fun name(row: JsonObject): String {
            require(row.getAsJsonPrimitive("revision").isNumber && row["revision"].asString.toLong() >= 0)
            require(row.getAsJsonPrimitive("alias").isString)
            return row["alias"].asString.also { require(DeviceNames.normalize(it) == it) }
        }
        return DeviceNames(name(account), name(own), own["revision"].asLong).also {
            require(normalized == null || it.device == normalized)
        }
    }

    private class MissingUpload : Exception()
    private class NoWeeklyQuota : Exception()

    private fun retire() {
        token = null
        blockedUntil = 0
        hostPresence = HostPresence()
        revoked = true
    }

    private fun request(path: String, status: Int = 200, body: ByteArray? = null, acceptDuplicate: Boolean = false, method: String? = null, renew: Boolean = true, renewalText: String? = null): ByteArray {
        checkAvailable()
        if (path.startsWith("files")) upload?.validate(mediaPolicy, uploadEnvelope)
        if (body != null && (path == "envelopes" || path.startsWith("envelopes/"))) {
            if (body[99].toInt() == 0) require(body.size <= mediaPolicy.textWireBytes)
            else checkNotNull(upload).validate(mediaPolicy, body.size)
        }
        val connection = relay.connection(base + path)
        try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.readTimeout = 8000
            connection.connectTimeout = 8000
            token?.let { connection.setRequestProperty("Authorization", "Bearer " + it) }
            if (method != null) connection.requestMethod = method
            if (body != null) {
                connection.doOutput = true
                connection.requestMethod = method ?: "POST"
                connection.setRequestProperty("Content-Type", if (path == "acks" || path == "aliases" || path.startsWith("files")) "application/json" else "application/octet-stream")
                // Bounded control requests must expose a 401 error body. Streaming mode can hide it.
                require(body.size <= 131072)
                connection.outputStream.use { it.write(body) }
            }
            if (method == "DELETE" && connection.responseCode == 404) return byteArrayOf()
            val missingUsage = path == "usage?include=state" && connection.responseCode == 404
            if (missingUsage || connection.responseCode in setOf(400, 401, 403, 429)) {
                val error = requireNotNull(connection.errorStream).use { stream ->
                    val bytes = ByteArrayOutputStream()
                    val buffer = ByteArray(1024)
                    while (true) {
                        val count = stream.read(buffer)
                        if (count < 0) break
                        require(bytes.size() + count <= 16384)
                        bytes.write(buffer, 0, count)
                    }
                    bytes.toByteArray().json()
                }
                if (missingUsage && error.get("error")?.asString == "unknown") throw NoWeeklyQuota()
                if (connection.responseCode == 400 && path.startsWith("session?") &&
                    error.get("error")?.asString == "outdated") {
                    blockedUntil = dev.trywink.UPDATE_NEEDED
                    if (::journal.isInitialized) save()
                    throw Suspended(blockedUntil)
                }
                if (connection.responseCode == 401 && renew && token != null && !path.startsWith("session?") &&
                    error.get("error")?.asString in setOf("unauthorized", "bad_challenge")) {
                    connection.disconnect()
                    authorize()
                    if (method == "PUT" && path.startsWith("envelopes/")) {
                        require(textPolicy.accepts(checkNotNull(inbox.change).text))
                    }
                    if (body != null && (path == "envelopes" || path.startsWith("files"))) {
                        require(textPolicy.accepts(renewalText ?: question))
                    }
                    return request(path, status, body, acceptDuplicate, method, renew = false)
                }
                if (retiresPairing(connection.responseCode, error)) {
                    retire()
                    if (::journal.isInitialized) save()
                    throw Revoked()
                }
                if (connection.responseCode == 403 && error.get("error")?.asString == "inactive") {
                    blockedUntil = Long.MAX_VALUE
                    if (::journal.isInitialized) save()
                    throw Suspended(blockedUntil)
                }
                if (connection.responseCode == 429 && error.get("error")?.asString == "suspended") {
                    val deadline = error.getAsJsonPrimitive("retryAt")
                    require(deadline.isNumber)
                    blockedUntil = deadline.asBigDecimal.longValueExact().also { require(it > 0) }
                    if (::journal.isInitialized) save()
                    throw Suspended(blockedUntil)
                }
            }
            if (connection.responseCode == 409 && (path == "aliases" || method != null)) throw Conflict()
            if (connection.responseCode == 404 && path.endsWith("/upload")) throw MissingUpload()
            check(connection.responseCode == status || (acceptDuplicate && connection.responseCode == 200)) { "Unexpected HTTP status " + connection.responseCode }
            val output = ByteArrayOutputStream()
            connection.inputStream.use {
                val buffer = ByteArray(4096)
                while (true) {
                    val count = it.read(buffer)
                    if (count < 0) break
                    check(output.size() + count <= 1048576)
                    output.write(buffer, 0, count)
                }
            }
            touched = System.currentTimeMillis()
            inbox.checkedAt = touched
            return output.toByteArray()
        } finally { connection.disconnect() }
    }

    fun enrol(reference: String) {
        require(reference.matches(Regex("WINK1-[A-Z2-7]{76}[ACEGIKMOQSUWY246]")))
        val decoded = Base32.decode(reference.substring(6) + "===")
        require(decoded.size == 48)
        channel = decoded.copyOf(16)
        host = decoded.sliceAt(16, 16)
        val secret = decoded.sliceAt(32, 16)
        val id = sha("wink/sealed/1 invitation id\u0000".toByteArray() + secret).copyOf(16)
        val tag = mac(secret, "wink/sealed/1 cloud tag".toByteArray()).copyOf(16)
        base = origin + "/v2/channels/" + hex(channel) + "/"
        val invitation = request("invitations/" + hex(id))
        require(invitation.size == 6649)
        require(invitation.copyOf(36).contentEquals(byteArrayOf(1, 1, 1, 1) + channel + id))
        require(invitation.sliceAt(44, 32).contentEquals(sha(tag)))
        signing = invitation.sliceAt(76, 1984)
        receiving = invitation.sliceAt(2060, 1216)
        require(sha(signing).copyOf(16).contentEquals(host))
        wire.verify("invitation", invitation, signing)
        val now = System.currentTimeMillis()
        require(ByteBuffer.wrap(invitation, 36, 8).long in (now + 1)..(now + 86400000))
        val proof = mac(secret, "wink/sealed/1 enrol proof\u0000".toByteArray() + channel + id + wire.keys)
        val label = wire.wrap(receiving, "label", channel + wire.kid, "Android".toByteArray().copyOf(64))
        val enrol = wire.sign("enrol", format + channel + id + tag + wire.keys + proof + label)
        require(enrol.size == 7855)
        check(!::journal.isInitialized)
        journal = storage(hex(channel))
        save(first = true)
        val answer = request("devices", 202, enrol).json()
        check(answer["device"].asString == hex(wire.kid) && answer["state"].asString == "pending")
    }

    fun authorize(active: () -> Boolean = { true }) {
        checkAvailable()
        token = null
        repeat(5) {
            check(active())
            if (session()) {
                if (cursor > 0) acknowledge(cursor)
                return
            }
            Thread.sleep(1000)
        }
        error("The computer has not enrolled this device")
    }

    private fun session(): Boolean {
        val endpoint = "session?client=android/0.1.4"
        val challenge = request(endpoint).json()["challenge"].asString.decode()
        val address = origin.toByteArray()
        require(challenge.size in 16..255 && address.size in 1..255)
        val proof = wire.sign("session", format + channel + wire.kid + address.size.toByte() + address + challenge.size.toByte() + challenge)
        val answer = request(endpoint, 200, proof).json()
        require(answer["role"].asString == "device")
        if (answer["state"].asString == "pending") return false
        require(answer["state"].asString == "enrolled")
        val policy = answer.getAsJsonObject("policy")
        fun positive(name: String): Int {
            val value = policy.getAsJsonPrimitive(name)
            require(value.isNumber)
            return value.asBigDecimal.intValueExact().also { require(it > 0) }
        }
        val negotiated = dev.trywink.TextPolicy(positive("textCharacters"), positive("textBytes"))
        val defaults = MediaUpload.Policy()
        fun limit(name: String, fallback: Int) = if (policy.has(name)) positive(name) else fallback
        mediaPolicy = MediaUpload.Policy(
            limit("video", defaults.video), limit("screenshot", defaults.screenshot), limit("audio", defaults.audio),
            limit("videoSeconds", defaults.videoSeconds), limit("audioSeconds", defaults.audioSeconds),
            limit("textWireBytes", defaults.textWireBytes)
        )
        val changed = textPolicy != negotiated
        textPolicy = negotiated
        if (!explicitCheck && blockedUntil != 0L && System.currentTimeMillis() >= blockedUntil) {
            blockedUntil = 0
            save()
        } else if (changed) save()
        token = answer["token"].asString.also { require(it.matches(Regex("[A-Za-z0-9._-]{1,1024}"))) }
        return true
    }

    fun toggle(index: Int) {
        check(asking)
        val before = inbox.selection
        inbox.selection = checkNotNull(choice).toggled(index).mask
        try { save() } catch (failure: Exception) {
            inbox.selection = before
            throw failure
        }
    }

    fun answerPicked(metadata: Map<String, String> = emptyMap()): String {
        check(asking)
        val active = checkNotNull(choice)
        require(active.canAnswerWith(textPolicy))
        return send(active.picked, metadata = metadata)
    }

    fun choose(index: Int, metadata: Map<String, String> = emptyMap()): String {
        require(asking && choice?.multiple == false && index in options.indices)
        return send(options[index], index, metadata = metadata)
    }

    fun send(text: String, option: Int? = null, media: MediaUpload? = null, metadata: Map<String, String> = emptyMap(), saved: () -> Unit = {}): String =
        submit(text, option, media, false, metadata, saved)

    // A terminal failure may still own a retry, an attachment, or a cancellation.
    // REPLIED alone does not mean the outbox is free.
    private val outboxFree get() = !revoked && blockedUntil <= System.currentTimeMillis() &&
        waitingFor == null && !hasUpload && !hasChange && prompt == null &&
        inbox.parallel == null
    val canReplyToHistory get() = outboxFree && inbox.progress == Progress.NONE
    val canContinueCurrent get() = outboxFree && (inbox.progress == Progress.NONE || inbox.resumableCancellation)

    fun selectReply(channel: String, root: String, entry: dev.trywink.InboxEntry?) {
        checkAvailable()
        check(channelId == channel)
        check(if (entry == null) canContinueCurrent else canReplyToHistory)
        if (entry != null) {
            check(root == entry.threadId)
            inbox.resume(entry)
            answer = entry.reply
            question = entry.text
        }
        check(conversation?.root == root)
    }

    fun continueThread(text: String, media: MediaUpload? = null, metadata: Map<String, String> = emptyMap(), saved: () -> Unit = {}): String {
        check(conversation != null && !asking && prompt == null)
        return submit(text, null, media, true, metadata, saved)
    }

    private fun submit(text: String, option: Int?, media: MediaUpload?, continuing: Boolean, metadata: Map<String, String>, saved: () -> Unit): String {
        checkAvailable()
        check(waitingFor == null && !hasUpload)
        if (option != null) require(asking && choice?.multiple == false && options.getOrNull(option) == text)
        require((text.isNotBlank() || media != null) && textPolicy.accepts(text))
        require(media == null || option == null)
        inbox.metadata = if (metadata.isEmpty()) byteArrayOf() else JsonObject().apply {
            metadata.forEach { (key, value) -> addProperty(key, value) }
        }.toString().encodeToByteArray().also { require(it.size <= 65532) }
        inbox.continuing = continuing
        if (!continuing) inbox.resolvedPrompt = byteArrayOf()
        inbox.selection = when {
            continuing -> inbox.selection
            option != null -> 1 shl option
            prompt != null && choice?.multiple == true && choice?.picked == text -> inbox.selection
            else -> 0
        }
        inbox.progress = Progress.NONE
        inbox.retryOf = null
        upload?.clear()
        upload = null
        if (media != null) {
            upload = media.prepare(wire.bytes(32), if (hostPresence.supportsTransfer()) MediaUpload.packer else null) { wire.bytes(32) }
            try { preflight(text, option) } catch (failure: Exception) {
                upload?.clear()
                upload = null
                throw failure
            }
            question = text
            // A continuation still owns the preceding reply until the new envelope has its ID.
            if (!continuing) answer = ""
            save()
            saved()
        }
        return finishSend(text, option, if (media == null) saved else ({}))
    }

    private fun preflight(text: String, option: Int?) {
        val current = upload ?: return
        val files = current.parts().map { it.description() }
        sealTask(text, option, files, sizing = true)
    }

    private fun checkReceiver() {
        if (upload?.packed != true || hostPresence.supportsTransfer()) return
        refreshPresence()
        check(hostPresence.supportsTransfer())
    }

    private fun finishSend(text: String, option: Int?, saved: () -> Unit = {}): String {
        checkAvailable()
        require(textPolicy.accepts(text))
        preflight(text, option)
        checkReceiver()
        fun complete(upload: MediaUpload.Upload) = upload.upload(relay, { save() }, { path ->
            try { request(path).json() } catch (_: MissingUpload) { null }
        }) { path, status, json ->
            val response = request(path, status, json.toString().toByteArray())
            if (status == 204) JsonObject() else response.json()
        }
        val uploaded = try {
            upload?.parts().orEmpty().map(::complete)
        } catch (block: Suspended) {
            blockedUntil = block.until
            save()
            throw block
        }
        val sealed = sealTask(text, option, uploaded)
        val id = sealed.sliceAt(24, 21).decodeToString()
        if (prompt == null && !inbox.continuing) {
            inbox.notes.clear()
            inbox.rootId = id
            inbox.rootText = text
            inbox.lastMessage = ""
        }
        if (inbox.continuing) {
            inbox.entries.firstOrNull { it.threadId != null && it.threadId == inbox.rootId }?.followUp = false
            val previous = inbox.lastMessage
            if (previous.isNotEmpty()) inbox.appendNotes(mapOf("sent:$id" to previous))
            if (answer.isNotEmpty()) inbox.appendNotes(mapOf("reply:$id" to answer))
            inbox.lastMessage = ""
        }
        pending = sealed
        question = text
        answer = ""
        save()
        saved()
        checkReceiver()
        acceptPost(id, request("envelopes", 201, pending))
        return id
    }

    private fun sealTask(text: String, option: Int?, uploaded: List<MediaUpload.Uploaded>?, replacing: String? = null,
                         parent: String? = null, action: String? = null, diagnostic: Boolean = false,
                         context: ByteArray = inbox.metadata, independent: Boolean = false, sizing: Boolean = false): ByteArray {
        val attachments = uploaded.orEmpty()
        val files = attachments.fold(byteArrayOf(attachments.size.toByte())) { result, item -> result + item.header }
        val now = Instant.now().truncatedTo(ChronoUnit.SECONDS)
        val id = replacing ?: (DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z-'").withZone(ZoneOffset.UTC).format(now) + hex(wire.bytes(2)))
        val doc = JsonObject().apply {
            addProperty("protocol", "wink/1")
            addProperty("id", id)
            addProperty("text", text)
            if (!diagnostic && context.isNotEmpty()) add("metadata", context.json())
            if (inbox.continuing) {
                addProperty("kind", "message")
                addProperty("thread", checkNotNull(inbox.rootId))
            } else if (parent == null && prompt == null) {
                addProperty("kind", "instruction")
                if (!diagnostic && !independent) inbox.retryOf?.let { addProperty("retryOf", it) }
            }
            if (parent != null) {
                addProperty("kind", checkNotNull(action))
                addProperty("refersTo", parent)
            }
            if (attachments.isNotEmpty()) upload?.recording()?.let { add("recording", it) }
            if (attachments.isNotEmpty()) add("attachments", com.google.gson.JsonArray().apply {
                attachments.forEach { add(it.metadata) }
            })
            prompt?.let {
                addProperty("kind", "message")
                addProperty("thread", it["thread"].asString)
                addProperty("answers", it["id"].asString)
                if (option != null) addProperty("option", option)
            }
            addProperty("createdAt", now.toString())
        }.toString().toByteArray()
        require(doc.size <= 65532)
        val paddedSize = (doc.size + 259) / 256 * 256
        // Single-recipient header, file descriptors, body tag and signature.
        val total = 1272 + 25 * attachments.size + paddedSize + 16 + 3373
        if (attachments.isNotEmpty()) {
            checkNotNull(upload).validate(mediaPolicy, total)
            uploadEnvelope = total
        } else require(total <= mediaPolicy.textWireBytes)
        if (sizing) return byteArrayOf()
        val padded = ByteBuffer.allocate(paddedSize).putInt(doc.size).put(doc).array()
        val key = wire.bytes(32)
        val wrapped = wire.wrap(receiving, "cek", channel + id.toByteArray() + host, key)
        val header = "wink".toByteArray() + format + byteArrayOf(1, 0) + channel + id.toByteArray() + ((parent ?: thread ?: inbox.rootId?.takeIf { inbox.continuing })?.toByteArray() ?: ByteArray(21)) +
            wire.kid + byteArrayOf(1) + host + files + wrapped + ByteBuffer.allocate(4).putInt(padded.size + 16).array()
        return wire.sign("envelope", header + gcm(Cipher.ENCRYPT_MODE, key, ByteArray(12), header, padded))
            .also { check(it.size == total) }
    }

    fun enqueue(text: String, metadata: Map<String, String> = emptyMap(), saved: () -> Unit = {}): String {
        checkAvailable()
        check(canQueue)
        require(text.isNotBlank() && textPolicy.accepts(text))
        val data = if (metadata.isEmpty()) byteArrayOf() else JsonObject().apply {
            metadata.forEach { (key, value) -> addProperty(key, value) }
        }.toString().encodeToByteArray().also { require(it.size <= 65532) }
        val value = sealTask(text, null, null, context = data, independent = true)
        val queued = InboxLog.Parallel(value, text, data)
        check(queued.id != pendingId)
        inbox.parallel = queued
        save()
        saved()
        postParallel()
        return queued.id
    }

    private fun acceptPost(id: String, response: ByteArray) {
        if (inbox.acceptUsage(id, response.json())) save()
    }

    private fun postParallel() {
        val queued = checkNotNull(inbox.parallel)
        require(textPolicy.accepts(queued.text))
        val posted = request("envelopes", 201, queued.sealed, acceptDuplicate = true, renewalText = queued.text)
        inbox.acceptUsage(queued.id, posted.json())
        queued.accepted = true
        save()
    }

    private fun promote(): Boolean {
        val next = inbox.parallel ?: return false
        inbox.parallel = null
        inbox.notes.clear()
        inbox.rootText = next.text
        inbox.rootId = next.id
        inbox.lastMessage = ""
        inbox.progress = Progress.NONE
        inbox.retryOf = null
        inbox.resolvedPrompt = byteArrayOf()
        inbox.metadata = next.metadata
        upload?.clear()
        upload = null
        pending = next.sealed
        question = next.text
        answer = ""
        return true
    }

    fun resend(): String {
        checkAvailable()
        check(canResend && textPolicy.accepts(question))
        checkReceiver()
        val previous = upload
        val next = previous?.prepareAgain(wire.bytes(32)) { wire.bytes(32) }
        previous?.clear()
        upload = next
        inbox.progress = Progress.NONE
        answer = ""
        if (next != null) save()
        return finishSend(question, null)
    }

    fun followUp(correction: String?): String {
        check(acceptsFollowUp && !hasChange)
        val parent = checkNotNull(waitingFor)
        val text = correction ?: question.codePoints().limit(80).toArray().let { String(it, 0, it.size) }
        require((correction == null || text.isNotBlank()) && textPolicy.accepts(text))
        val action = if (correction == null) "cancellation" else "correction"
        val envelope = sealTask(text, null, null, parent = parent, action = action)
        inbox.awaitingRoot = null
        inbox.progress = if (correction == null) Progress.CANCELLING else Progress.CORRECTING
        upload?.clear()
        upload = null
        pending = envelope
        if (correction != null) question = correction
        save()
        val id = checkNotNull(pendingId)
        acceptPost(id, request("envelopes", 201, pending))
        return id
    }

    fun change(text: String?): Boolean {
        check(withdrawable)
        if (text != null) require(editable && text.isNotBlank() && textPolicy.accepts(text))
        val replacement = text?.let { sealTask(it, null, null, pendingId) } ?: byteArrayOf()
        inbox.change = InboxLog.Change(replacement, text.orEmpty())
        save()
        return applyChange()
    }

    private fun applyChange(): Boolean {
        val id = checkNotNull(pendingId)
        val change = checkNotNull(inbox.change)
        try {
            if (change.withdraw) {
                request("envelopes/" + id, 204, method = "DELETE")
                inbox.record(question, "", withdrawn = true)
                inbox.retire(id)
                upload?.clear()
                upload = null
                pending = byteArrayOf()
                question = ""
                answer = ""
            } else {
                require(textPolicy.accepts(change.text))
                val response = request("envelopes/" + id, 200, change.replacement, method = "PUT").json()
                inbox.acceptUsage(id, response)
                pending = change.replacement
                inbox.rootText = change.text
                question = change.text
            }
        } catch (_: Conflict) {
            inbox.change = null
            save()
            return false
        }
        inbox.change = null
        save()
        return true
    }

    /** Reuses the exact signed bytes after an interrupted request, including a lost 201. */
    fun retry(expectDuplicate: Boolean = false) {
        checkAvailable()
        require(textPolicy.accepts(question))
        check(!hasChange && !received)
        val id = checkNotNull(pendingId)
        checkReceiver()
        val response = if (expectDuplicate) request("envelopes", 200, pending)
            else request("envelopes", 201, pending, acceptDuplicate = true)
        acceptPost(id, response)
    }

    fun refreshPrompt(): String? {
        check(asking)
        return reply(checkNotNull(thread))
    }

    fun reply(task: String, requireDone: Boolean = true): String? {
        require(task == waitingFor || (asking && task == thread))
        val batch = envelopes()
        val parent = if (isFollowUp) pending.sliceAt(45, 21).decodeToString() else null
        val root = thread ?: task
        val expectedReceipts = if (requireDone) setOf(task, root) else emptySet()
        val replay = inbox.parallel == null && inbox.buffered.isNotEmpty()
        if (batch.size() == 0 && !replay) return null
        var upTo = cursor
        val updates = linkedMapOf<String, String>()
        val entries = mutableMapOf<String, JsonObject>()
        val receipts = mutableMapOf<String, JsonObject>()
        val ids = mutableSetOf<String>()
        val held = if (replay) inbox.buffered.toList() else emptyList()
        var routed = false
        for (index in -held.size until batch.size()) {
            val row = if (index >= 0) batch[index].asJsonObject else null
            val n = row?.get("n")?.asLong ?: upTo
            if (row != null) require(n > upTo)
            val envelope = row?.get("envelope")?.asString?.decode() ?: held[index + held.size]
            val opened = open(root, parent, envelope)
            val target = when (envelope[6].toInt()) {
                2 -> opened["id"].asString
                3 -> opened["about"].asString
                else -> null
            }
            if (target != null && target == inbox.parallel?.id) {
                if (inbox.buffered.none { it.contentEquals(envelope) }) inbox.buffered.add(envelope)
                routed = true
                upTo = n
                continue
            }
            val diagnostic = when (envelope[6].toInt()) {
                2 -> opened["id"].asString in this.inbox.diagnostics
                3 -> opened["about"].asString in this.inbox.diagnostics
                else -> false
            }
            if (diagnostic) {
                upTo = n
                continue
            }
            require(ids.add(hex(envelope.sliceAt(24, 21))))
            if (envelope[6] == 4.toByte()) {
                presence(opened)
            } else if (envelope[6] == 2.toByte()) {
                val id = opened["id"].asString
                if (id in expectedReceipts || id == parent) {
                    val previous = receipts[id]?.get("state")?.asString
                    val next = opened["state"].asString
                    if (previous !in setOf("done", "failed") && !(previous == "working" && next == "received")) {
                        receipts[id] = opened
                    }
                } else require(this.inbox.completed(id))
            } else {
                val owner = opened["about"].asString
                if (opened["kind"].asString == "note") {
                    val text = opened["text"].asString
                    require(text.encodeToByteArray().size <= 65532)
                    updates[opened["id"].asString] = text
                } else require(entries.put(owner, opened) == null)
            }
            upTo = n
        }
        if (updates.isNotEmpty() || routed) {
            inbox.appendNotes(updates)
            if (entries.isEmpty() && receipts.isEmpty()) {
                cursor = upTo
                if (replay) inbox.buffered.clear()
                save()
                acknowledge(upTo)
                return null
            }
        }
        // A partial batch stays unacknowledged until the missing half arrives. In particular
        // a root receipt cannot be consumed as the completion of a different instruction.
        val priorQuestion = (received || asking) && task == root && entries[root]?.get("kind")?.asString == "question"
        val messageFailed = task != root && receipts[task]?.get("state")?.asString == "failed"
        val rootFailed = task != root && receipts[root]?.get("state")?.asString == "failed"
        if (!receipts.keys.containsAll(expectedReceipts) && !priorQuestion && !messageFailed && !rootFailed) return null
        val action = receipts[root]
        val state = action?.get("state")?.asString
        if (entries.isEmpty() && state in setOf("received", "working") && task == root) {
            if (asking || isFollowUp || inbox.awaitingRoot != null) return null
            if (progress != Progress.WORKING) {
                inbox.progress = if (state == "received") Progress.RECEIVED else Progress.WORKING
            }
            cursor = upTo
            if (replay) inbox.buffered.clear()
            save()
            acknowledge(upTo)
            return null
        }
        if (task != root && !messageFailed && !rootFailed && receipts[task]?.get("state")?.asString != "done") return null
        val original = parent?.let(receipts::get)
        val originalState = original?.get("state")?.asString
        val combined = originalState in setOf("done", "failed")
        if (parent != null) {
            if (state !in setOf("done", "failed")) return null
            if (parent in entries && !combined) return null
        }
        val final = when {
            combined -> original
            messageFailed && !rootFailed && state != "done" -> receipts[task]
            else -> action
        }
        val finalState = final?.get("state")?.asString
        val entry = entries[if (combined) parent else root]
        val isQuestion = entry?.get("kind")?.asString == "question"
        val superseded = isQuestion && inbox.continuing && state == "done" &&
            dev.trywink.ChoicePrompt.superseded(checkNotNull(entry)["id"].asString, task, null)
        if (superseded) validatePrompt(checkNotNull(entry))
        val asking = isQuestion && !superseded
        val outcome = when {
            asking -> {
                require(parent == null && (state in setOf("received", "working") || state == null && priorQuestion))
                validatePrompt(checkNotNull(entry))
                Progress.NONE
            }
            parent != null && !combined && state == "failed" -> Progress.ACTION_FAILED
            finalState == "failed" -> when {
                final?.get("code")?.asString == "cancelled" -> Progress.CANCELLED
                (pending.getOrNull(99)?.toInt() != 0 && upload == null) || task != root || isFollowUp || inbox.continuing -> Progress.FAILED_ATTACHMENT
                else -> Progress.FAILED
            }
            combined -> Progress.NONE
            state == "done" && progress == Progress.CANCELLING -> Progress.CANCELLATION_SENT
            state == "done" && progress == Progress.CORRECTING -> Progress.CORRECTION_SENT
            state == "done" || !requireDone && entry != null -> Progress.NONE
            else -> return null
        }
        val text = when (outcome) {
            Progress.CANCELLED -> "Cancelled"
            Progress.FAILED, Progress.FAILED_ATTACHMENT, Progress.ACTION_FAILED -> final?.get("reason")?.asString ?: "Task failed"
            else -> entry?.get("text")?.asString ?: final?.get("reply")?.asString ?: "Done"
        }
        fun resultOf(receipt: JsonObject?, message: JsonObject?): HistoryResult {
            val stateName = receipt?.get("state")?.asString
            val cancelled = receipt?.get("code")?.let { it.isJsonPrimitive && it.asString == "cancelled" } == true
            val body = message?.get("text") ?: receipt?.get("reply")
            return HistoryResult.classify(stateName, cancelled, message?.get("kind")?.asString,
                body != null && body.isJsonPrimitive && body.asJsonPrimitive.isString && body.asString.isNotBlank())
        }
        if (messageFailed && state in setOf("done", "failed")) {
            inbox.record(question, receipts[task]?.get("reason")?.asString ?: "Answer failed", result = resultOf(receipts[task], null))
        }
        if (combined) {
            val result = entries[root]?.get("text")?.asString ?: action?.get("reply")?.asString
                ?: action?.get("reason")?.takeIf { it.isJsonPrimitive }?.asString ?: if (state == "failed") "Task failed" else "Done"
            inbox.record(question, result, result = resultOf(action, entries[root]))
        }
        entry?.get("text")?.asString?.takeIf { it != text }?.let { inbox.record(question, it, result = resultOf(null, entry)) }
        if (state in setOf("done", "failed")) inbox.retire(root)
        if (combined) inbox.retire(checkNotNull(parent))
        if (task != root) inbox.retire(task)
        inbox.retryOf = if (outcome == Progress.FAILED) task else null
        if (outcome != Progress.FAILED) {
            upload?.clear()
            upload = null
        }
        inbox.awaitingRoot = if (outcome in setOf(Progress.CANCELLATION_SENT, Progress.CORRECTION_SENT, Progress.ACTION_FAILED)) parent else null
        if ((inbox.continuing || prompt != null && task != root) && outcome == Progress.NONE && !messageFailed) {
            inbox.lastMessage = question
        }
        inbox.continuing = false
        inbox.progress = outcome
        cursor = upTo
        if (superseded) {
            inbox.resolvedPrompt = checkNotNull(entry).toString().encodeToByteArray()
            inbox.selection = 0
        } else if (asking) {
            inbox.selection = 0
            inbox.resolvedPrompt = byteArrayOf()
        } else if (prompt != null && state in setOf("done", "failed")) {
            inbox.resolvedPrompt = checkNotNull(prompt).toString().encodeToByteArray()
            if (messageFailed || task == root) inbox.selection = 0
        }
        prompt = when {
            asking -> entry
            messageFailed && !rootFailed && state != "done" -> prompt
            else -> null
        }
        answer = text
        // The signed receipt has already been checked. Do not assign a related task's time to this row.
        val completedAt = if (task == root && parent == null && !isQuestion && outcome == Progress.NONE && state == "done") {
            Instant.parse(checkNotNull(action)["at"].asString)
        } else null
        inbox.record(question, answer, completedAt = completedAt, result = resultOf(final, entry))
        val latest = inbox.entries.first()
        latest.threadId = inbox.rootId
        inbox.remember(latest, if (outcome == Progress.CANCELLED) final?.get("id")?.asString else null)
        if (!asking && (inbox.notes.isNotEmpty() || inbox.resolvedPrompt.isNotEmpty() || inbox.lastMessage.isNotEmpty())) {
            latest.followUp = latest.result in setOf(HistoryResult.REPLIED, HistoryResult.FAILED,
                HistoryResult.COMPLETED, HistoryResult.CANCELLED)
        }
        pending = byteArrayOf()
        if (replay) inbox.buffered.clear()
        val completed = answer
        if (prompt == null && inbox.awaitingRoot == null) promote()
        save()
        acknowledge(upTo)
        return completed
    }

    private fun validatePrompt(row: JsonObject) {
        val identifier = Regex("[0-9]{8}T[0-9]{6}Z-[0-9a-f]{4}")
        require(row["kind"].asString == "question" && row["thread"].asString.matches(identifier))
        require(row["thread"].asString == row["about"].asString && row["id"].asString.matches(identifier))
        require(row.get("multiple")?.let { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean } != false)
        require(row.get("header")?.let { it.isJsonPrimitive && it.asJsonPrimitive.isString } != false)
        require(row.getAsJsonPrimitive("text").isString)
        val labels = row.getAsJsonArray("options")
        require(labels.size() in 1..8 && labels.all {
            it.isJsonPrimitive && it.asJsonPrimitive.isString && it.asString.isNotBlank() && it.asString.encodeToByteArray().size <= 5000
        })
    }

    private fun acknowledge(position: Long) {
        val ack = JsonObject().apply { addProperty("upTo", position) }
        request("acks", 204, ack.toString().toByteArray())
    }

    private fun open(task: String, parent: String?, envelope: ByteArray): JsonObject {
        require(envelope.size in 4917..70197)
        val receipt = envelope[6] == 2.toByte()
        val kind = when (envelope[6].toInt()) {
            2 -> byteArrayOf(2, envelope[7])
            4 -> byteArrayOf(4, 0)
            else -> byteArrayOf(3, 0)
        }
        val about = if (receipt) envelope.sliceAt(45, 21) else ByteArray(21)
        require(envelope.copyOf(24).contentEquals("wink".toByteArray() + format + kind + channel))
        require(envelope.sliceAt(45, 55).contentEquals(about + host + byteArrayOf(1) + wire.kid + byteArrayOf(0)))
        val length = ByteBuffer.wrap(envelope, 1268, 4).int
        require(length in 272..65552 && length % 256 == 16 && envelope.size == 1272 + length + 3373)
        wire.verify("envelope", envelope, signing)
        val id = envelope.sliceAt(24, 21)
        val key = wire.unwrap(envelope.sliceAt(100, 1168), channel + id + wire.kid)
        val padded = gcm(Cipher.DECRYPT_MODE, key, ByteArray(12), envelope.copyOf(1272), envelope.sliceAt(1272, length))
        val size = ByteBuffer.wrap(padded).int
        require(size in 1..65532 && (size + 259) / 256 * 256 == padded.size)
        require(padded.drop(size + 4).all { it == 0.toByte() })
        val entry = padded.sliceAt(4, size).json()
        if (envelope[6].toInt() == 4) return entry
        if (receipt) {
            require(envelope[7].toInt() in 1..2 && entry["id"].asString == about.decodeToString())
            require(entry["state"].asString in if (envelope[7].toInt() == 1) setOf("received", "working") else setOf("done", "failed"))
            Instant.parse(entry["at"].asString)
            return entry
        }
        require(entry["id"].asString == id.decodeToString() && entry["kind"].asString in setOf("reply", "question", "note"))
        val owner = entry["about"].asString
        if (owner in inbox.diagnostics) {
            require(entry["thread"].asString == owner && entry["kind"].asString == "reply")
            require(entry.getAsJsonPrimitive("text").isString)
            return entry
        }
        if (owner == inbox.parallel?.id) {
            require(entry["thread"].asString == owner && entry.getAsJsonPrimitive("text").isString)
            return entry
        }
        require(owner == task || owner == parent)
        require(entry["thread"].asString == if (inbox.continuing) checkNotNull(inbox.rootId) else owner)
        require(entry.getAsJsonPrimitive("text").isString)
        return entry
    }

}

/** A successful snapshot replaces the balance even when the current plan has no allowance. */
internal fun InboxLog.replaceUsage(snapshot: JsonObject?) {
    usage = snapshot?.weeklyUsage()
}

/** A matching acknowledgment may update the balance. A duplicate with no usage leaves it intact. */
internal fun InboxLog.acceptUsage(expected: String, posted: JsonObject): Boolean {
    val id = posted["id"]
    require(id != null && id.isJsonPrimitive && id.asJsonPrimitive.isString && id.asString == expected)
    val balance = posted["usage"]?.takeIf { it.isJsonObject }?.asJsonObject?.weeklyUsage() ?: return false
    if (balance == usage) return false
    usage = balance
    return true
}

internal fun JsonObject.weeklyUsage(now: Long = System.currentTimeMillis()): WeeklyUsage? {
    fun number(name: String) = get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asBigDecimal
    return try {
        WeeklyUsage(number("media")?.intValueExact() ?: return null,
            number("mediaLimit")?.intValueExact() ?: return null,
            number("messages")?.intValueExact() ?: return null,
            number("limit")?.intValueExact() ?: return null,
            number("resetAt")?.longValueExact() ?: return null).takeIf { it.current(now) }
    } catch (_: ArithmeticException) {
        null
    } catch (_: IllegalArgumentException) {
        null
    }
}

/** A failed request alone says nothing about whether this device is still paired. */
internal fun retiresPairing(status: Int, failure: JsonObject): Boolean {
    val code = failure.get("error") ?: return false
    return status == 403 && code.isJsonPrimitive && code.asJsonPrimitive.isString &&
        code.asString in setOf("revoked", "unknown_key")
}

/** A restart can replay committed mail before the first new item. Never deliver it twice. */
internal fun unreadEnvelopes(page: JsonArray, committed: Long): JsonArray {
    val result = JsonArray()
    var previous = 0L
    for (item in page) {
        val field = requireNotNull(item.asJsonObject.get("n"))
        require(field.isJsonPrimitive && field.asJsonPrimitive.isNumber)
        val number = requireNotNull(field.asString.toLongOrNull())
        require(number > previous)
        previous = number
        if (number > committed) result.add(item)
    }
    return result
}
