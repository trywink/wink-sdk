package dev.trywink.client

import org.junit.Assert.*
import dev.trywink.InboxEntry.Result as HistoryResult
import org.junit.Test

class DeviceSnapshotTest {
    @Test fun committedReplyReplayedAfterRestartDoesNotBlockTheNextOne() {
        fun read(cursor: Long, vararg values: String): List<Long> {
            val page = com.google.gson.JsonArray()
            for (value in values) page.add(com.google.gson.JsonParser.parseString("""{"n":$value}"""))
            return unreadEnvelopes(page, cursor).map { it.asJsonObject["n"].asLong }
        }
        assertEquals(listOf(4L), read(3, "3", "4"))
        assertEquals(listOf(4L), read(3, "4"))
        assertEquals(listOf(4L, 7L), read(3, "1", "3", "4", "7"))
        assertTrue(read(3, "2", "3").isEmpty())
        assertTrue(read(4).isEmpty())
        assertThrows(IllegalArgumentException::class.java) { read(3, "4", "4") }
        assertThrows(IllegalArgumentException::class.java) { read(3, "4", "2") }
        for (invalid in listOf("0", "-1", "null", "3.5", "9223372036854775808", "\"4\"")) {
            assertThrows(IllegalArgumentException::class.java) { read(3, invalid) }
        }
    }

    @Test fun threeAttachmentsKeepDistinctKeysOrderAndLimitsAcrossRecovery() {
        val movie = ByteArray(4) + "ftypisom".toByteArray() + ByteArray(500)
        val png = org.bouncycastle.util.encoders.Hex.decode("89504e470d0a1a0a") + ByteArray(512)
        val audio = ByteArray(4) + "ftypM4A ".toByteArray() + ByteArray(80)
        val voice = MediaUpload(audio, MediaUpload.Type.M4A, 1200)
        val combined = MediaUpload(movie, MediaUpload.Type.MP4, 2250, voice, screenshot = png)
        var key = 0
        fun nextKey() = ByteArray(32) { key.toByte() }.also { key++ }
        val original = combined.prepare(nextKey(), voiceKey = ::nextKey)
        val bytes = original.encode()
        assertEquals(-5, java.nio.ByteBuffer.wrap(bytes).int)
        val restored = MediaUpload.restore(bytes)
        assertArrayEquals(bytes, restored.encode())
        val retried = restored.prepareAgain(nextKey(), ::nextKey)
        val allKeys = mutableSetOf<String>()
        for (upload in listOf(restored, MediaUpload.restore(retried.encode()))) {
            val files = upload.parts().map { it.description().metadata }
            assertEquals(listOf("video/mp4", "image/png", "audio/mp4"), files.map { it["contentType"].asString })
            assertEquals(listOf(movie.size, png.size, audio.size), files.map { it["size"].asInt })
            files.forEach { assertTrue(allKeys.add(it.getAsJsonObject("file")["key"].asString)) }
            upload.validate(MediaUpload.Policy(), 5500)
            for (policy in listOf(MediaUpload.Policy(audio = 5500), MediaUpload.Policy(screenshot = 5500),
                MediaUpload.Policy(video = 5500))) {
                assertThrows(IllegalArgumentException::class.java) { upload.validate(policy, 5500) }
            }
        }
        // A damaged middle length must never consume the independent voice note.
        val header = java.nio.ByteBuffer.wrap(bytes.copyOf())
        header.putInt(8 + header.getInt(4), Int.MAX_VALUE)
        assertThrows(IllegalArgumentException::class.java) { MediaUpload.restore(header.array()) }
        assertThrows(IllegalArgumentException::class.java) {
            MediaUpload(movie, MediaUpload.Type.MP4, 2250, voice, screenshot = ByteArray(32))
        }
        val legacy = MediaUpload(png, voice = voice).prepare(nextKey(), voiceKey = ::nextKey).encode()
        assertEquals(-2, java.nio.ByteBuffer.wrap(legacy).int)
        assertArrayEquals(legacy, MediaUpload.restore(legacy).encode())
    }

    @Test fun exactMediaLimitsIncludeTagsAndEnvelopeAfterPacking() {
        val policy = MediaUpload.Policy()
        val envelope = 5500
        for ((type, max, duration) in listOf(
            Triple(MediaUpload.Type.MP4, 8_000_000, 45_000),
            Triple(MediaUpload.Type.PNG, 5_000_000, null),
            Triple(MediaUpload.Type.M4A, 1_000_000, 60_000)
        )) {
            policy.check(type, max - envelope, duration, envelope)
            assertThrows(IllegalArgumentException::class.java) {
                policy.check(type, max - envelope + 1, duration, envelope)
            }
            if (duration != null) assertThrows(IllegalArgumentException::class.java) {
                policy.check(type, max - envelope, duration + 1, envelope)
            }
        }
        val voice = MediaUpload(ByteArray(4) + "ftypM4A ".toByteArray() + ByteArray(1024), MediaUpload.Type.M4A, 2000)
        val lower = policy.copy(audio = 500 + 16 + envelope, audioSeconds = 2)
        val original = voice.prepare(ByteArray(32))
        assertThrows(IllegalArgumentException::class.java) { original.validate(lower, envelope) }
        val packed = voice.prepare(ByteArray(32), { _, _ -> ByteArray(500) })
        packed.validate(lower, envelope)
        assertThrows(IllegalArgumentException::class.java) { packed.validate(lower, envelope + 1) }
        assertThrows(IllegalArgumentException::class.java) { packed.validate(lower.copy(audioSeconds = 1), envelope) }
        val png = org.bouncycastle.util.encoders.Hex.decode("89504e470d0a1a0a") + ByteArray(1048576)
        val combined = MediaUpload(png, voice = voice).prepare(ByteArray(32)) { ByteArray(32) { 1 } }
        combined.validate(policy.copy(screenshot = png.size + 32 + envelope), envelope)
        assertThrows(IllegalArgumentException::class.java) {
            combined.validate(policy.copy(screenshot = png.size + 31 + envelope), envelope)
        }
        assertThrows(IllegalArgumentException::class.java) { combined.validate(lower, envelope) }
    }

    @Test fun resolvingOneFollowUpDoesNotResolveAnotherWithTheSameWords() {
        val log = InboxLog()
        repeat(2) {
            log.record("same", "ok", result = HistoryResult.REPLIED)
            log.entries.first().followUp = true
        }
        val restored = InboxLog.decode(log.encode())
        restored.entries.last().followUp = false
        assertEquals(listOf(true, false), InboxLog.decode(restored.encode()).entries.map { it.followUp })
    }

    @Test fun recordingAreaSurvivesRecoveryAndResealing() {
        val movie = ByteArray(4) + "ftypisom".toByteArray() + ByteArray(20)
        val zone = dev.trywink.RecordingZone(5f, 4f, 320f, 180f)
        val video = MediaUpload(movie, MediaUpload.Type.MP4, 2250, zone = zone)
        val restored = MediaUpload.restore(video.prepare(ByteArray(32)).encode())
        val details = checkNotNull(restored.prepareAgain(ByteArray(32) { 1 }).recording())
        assertEquals("screen", details["kind"].asString)
        assertEquals(2.25, details["duration"].asDouble, 0.0)
        assertEquals(320, details.getAsJsonObject("zone")["width"].asInt)
        assertFalse(MediaUpload(movie, MediaUpload.Type.MP4, 2250).prepare(ByteArray(32)).recording()!!.has("zone"))
    }

    @Test fun transferRequiresCurrentSignedSupportAndStrictSavings() {
        val now = 100_000_000L
        val signal = dev.trywink.HostPresence.Attendance(now, now, true, false, null, transfer = true)
        val ready = dev.trywink.HostPresence(true).hear(signal)
        assertTrue(ready.supportsTransfer(now))
        assertFalse(ready.supportsTransfer(now + 86_400_000))
        assertFalse(ready.take(false, null, now).supportsTransfer(now))
        assertFalse(ready.hear(signal.copy(transfer = false)).supportsTransfer(now))
        val png = org.bouncycastle.util.encoders.Hex.decode("89504e470d0a1a0a") + ByteArray(100)
        val item = MediaUpload(png)
        assertFalse(item.prepare(ByteArray(32)).packed)
        assertFalse(item.prepare(ByteArray(32), { _, input -> input.copyOf() }).packed)
        val packed = item.prepare(ByteArray(32), { _, _ -> ByteArray(70) })
        assertTrue(packed.packed)
        val stored = packed.encode()
        val restored = MediaUpload.restore(stored)
        assertArrayEquals(stored, restored.encode())
        assertTrue(restored.prepareAgain(ByteArray(32) { 1 }).packed)
        java.nio.ByteBuffer.wrap(stored).putInt(4, 70)
        assertThrows(IllegalArgumentException::class.java) { MediaUpload.restore(stored) }
    }

    @Test fun onlyExplicitDeviceRefusalsRetireThePairing() {
        val error = com.google.gson.JsonObject()
        assertFalse(retiresPairing(403, error))
        for (code in listOf("revoked", "unknown_key", "inactive", "unauthorized", "suspended", "unknown")) {
            error.addProperty("error", code)
            assertEquals(code == "revoked" || code == "unknown_key", retiresPairing(403, error))
            for (status in listOf(401, 404, 429, 503)) assertFalse(retiresPairing(status, error))
        }
        error.add("error", com.google.gson.JsonArray().apply { add("revoked") })
        assertFalse(retiresPairing(403, error))
    }

    @Test fun retiredSnapshotPreservesHistoryAndRejectsDamage() {
        val old = DeviceSnapshot.decode(image, 9999, channel)
        assertFalse(old.revoked)
        val data = DeviceSnapshot(9999, channel, old.signing, old.receiving, old.identity,
            old.cursor, old.pending, old.question, old.answer, revoked = true).encode()
        val retired = DeviceSnapshot.decode(data, 9999, channel)
        assertTrue(retired.revoked)
        assertEquals(old.answer, retired.answer)
        for (bad in listOf(data.copyOf(data.size - 1), data.copyOf().apply { this[lastIndex] = 0 })) {
            assertThrows(IllegalArgumentException::class.java) { DeviceSnapshot.decode(bad, 9999, channel) }
        }
    }

    @Test fun matchingPostRefreshesTheBalanceAndAPlanChangeClearsIt() {
        val full = com.google.gson.JsonObject().apply {
            addProperty("media", 0)
            addProperty("mediaLimit", 50)
            addProperty("messages", 0)
            addProperty("limit", 150)
            addProperty("resetAt", System.currentTimeMillis() + 60_000L)
        }
        val log = InboxLog().apply { replaceUsage(full) }
        assertEquals("100%", log.usage?.remainingPercent)
        val posted = com.google.gson.JsonObject().apply {
            addProperty("id", "task")
            addProperty("expires", System.currentTimeMillis() + 60_000L)
            add("usage", full.deepCopy().apply { addProperty("messages", 1) })
        }
        assertThrows(IllegalArgumentException::class.java) { log.acceptUsage("other", posted) }
        assertEquals("100%", log.usage?.remainingPercent)
        assertTrue(log.acceptUsage("task", posted))
        val restored = InboxLog.decode(log.encode())
        assertEquals("99%", restored.usage?.remainingPercent)
        assertFalse(restored.acceptUsage("task", posted))
        assertFalse(restored.acceptUsage("task", posted.apply { remove("usage") }))
        assertFalse(restored.acceptUsage("task", posted.apply { addProperty("usage", false) }))
        assertEquals("99%", restored.usage?.remainingPercent)
        restored.replaceUsage(com.google.gson.JsonObject())
        assertNull(InboxLog.decode(restored.encode()).usage)
        restored.replaceUsage(full)
        restored.replaceUsage(null)
        assertNull(restored.usage)
    }

    @Test fun onlyCompleteCurrentBalancesSurviveARestart() {
        val report = com.google.gson.JsonObject().apply {
            addProperty("media", 51)
            addProperty("mediaLimit", 50)
            addProperty("messages", 149)
            addProperty("limit", 150)
            addProperty("resetAt", 200L)
        }
        val value = checkNotNull(report.weeklyUsage(100L))
        assertEquals("<1%", value.remainingPercent)
        val log = InboxLog().apply { usage = value }
        assertEquals(value, InboxLog.decode(log.encode()).usage)
        assertNull(report.weeklyUsage(200L))
        for (field in listOf("media", "mediaLimit", "messages", "limit", "resetAt")) {
            for (bad in listOf(com.google.gson.JsonPrimitive(-1), com.google.gson.JsonPrimitive(1.5),
                com.google.gson.JsonPrimitive("1"), com.google.gson.JsonPrimitive(true))) {
                assertNull(report.deepCopy().apply { add(field, bad) }.weeklyUsage(100L))
            }
            assertNull(report.deepCopy().apply { remove(field) }.weeklyUsage(100L))
        }
        assertNull(report.apply { addProperty("limit", 0) }.weeklyUsage(100L))
    }

    @Test fun archivedResultsNeverGuessSuccessFromMessageText() {
        val log = InboxLog()
        for ((result, label) in listOf(
            HistoryResult.classify("failed", false, "reply", true) to "Failed",
            HistoryResult.classify("failed", true, null, false) to "Cancelled",
            HistoryResult.classify("done", false, null, false) to "Completed without a reply",
            HistoryResult.classify(null, false, "question", true) to "Question",
            HistoryResult.classify(null, false, null, true) to "History"
        )) {
            log.record("Task", "Reply ready", result = result)
            assertEquals(label, log.entries.first().summary())
            assertNotEquals("✓", result.symbol)
        }
        log.record("Task", "", withdrawn = true)
        val restored = InboxLog.decode(log.encode()).entries
        assertEquals("Withdrawn", restored.first().summary())
        assertEquals(log.entries.map { it.result }, restored.map { it.result })
        assertTrue(restored.none { it.result.symbol == "✓" })
        assertEquals(HistoryResult.REPLIED, HistoryResult.classify("done", false, "reply", true))
    }

    @Test fun verifiedReceiptsKeepTheirAgeOnRestore() {
        val at = java.time.Instant.parse("2026-01-01T00:00:00.123456789Z")
        val log = InboxLog().apply { record("Task", "Reply", completedAt = at, result = HistoryResult.REPLIED) }
        val row = log.entries.single()
        assertEquals("Reply ready · just now", row.summary(at.plusSeconds(59)))
        assertEquals("Reply ready · 1m ago", row.summary(at.plusSeconds(60)))
        assertEquals("Reply ready", row.summary(at.minusSeconds(1)))
        val restored = InboxLog.decode(log.encode())
        assertEquals("Reply ready · just now", restored.entries.single().summary(at))
        assertEquals(at, restored.entries.single().completedAt)
        assertEquals(log.entries, restored.entries)
        assertArrayEquals(log.encode(), restored.encode())
        val old = InboxLog().apply { record("Task", "Reply") }.encode()
        assertArrayEquals(old, log.encode().copyOf(old.size))
        val legacy = InboxLog.decode(old)
        assertEquals("History", legacy.entries.single().summary(at))
        assertNull(legacy.entries.single().completedAt)
        assertArrayEquals(old, legacy.encode())
        val data = log.encode()
        for (index in listOf(old.size + 1, old.size + 10, data.size - 4)) {
            assertThrows(IllegalArgumentException::class.java) {
                InboxLog.decode(data.copyOf().apply { this[index] = 127 })
            }
        }
        log.checkedAt = at.toEpochMilli()
        log.metadata = byteArrayOf(1, 2)
        val again = InboxLog.decode(log.encode())
        assertEquals(log.checkedAt, again.checkedAt)
        assertArrayEquals(log.metadata, again.metadata)
    }

    private val channel = ByteArray(16) { it.toByte() }
    private val image = DeviceSnapshot(9999, channel, ByteArray(1984), ByteArray(1216), ByteArray(1312),
        2, ByteArray(0), "Question", "Reply").encode()

    @Test fun sameChannelRequiresRevocationAndAnAuthorizedReplacement() {
        class File : dev.trywink.ReplaceableJournal {
            var bytes: ByteArray? = null
            var afterRename = false
            override fun read() = bytes?.copyOf()
            override fun create(data: ByteArray) { check(bytes == null); bytes = data.copyOf() }
            override fun update(data: ByteArray) { check(bytes != null); bytes = data.copyOf() }
            override fun replace(expected: ByteArray, data: ByteArray) {
                check(expected.contentEquals(bytes))
                update(data)
                if (afterRename) error("late verification failure")
            }
        }
        val files = mutableMapOf<String, File>()
        val id = org.bouncycastle.util.encoders.Hex.toHexString(channel)
        fun open(name: String) = files.getOrPut(name) { File() }
        fun restart() = ChannelBinding(9999, ::open)
        val old = DeviceSnapshot(9999, channel, ByteArray(1984), ByteArray(1216), ByteArray(1312),
            2, ByteArray(0), "Old", "History", revoked = true).encode()
        restart().bind(id)
        open(id).create(old)
        fun link(data: ByteArray, cancel: Boolean = false) {
            val attempt = dev.trywink.PairingAttempt()
            restart().enrol(id, attempt) { storage ->
                storage(id).create(data)
                if (cancel) attempt.cancel()
                AutoCloseable {}
            }
        }
        assertThrows(IllegalStateException::class.java) { link(image, true) }
        assertThrows(IllegalStateException::class.java) { link(old) }
        assertThrows(IllegalArgumentException::class.java) { link(image.copyOf().apply { this[8] = 9 }) }
        assertArrayEquals(old, open(id).read())
        open(id).afterRename = true
        link(image)
        assertEquals(id, restart().current())
        assertArrayEquals(image, open(id).read())
        assertThrows(IllegalStateException::class.java) { link(image) }
        assertArrayEquals(image, open(id).read())
    }

    @Test fun restoreChecksScopeVersionAndFraming() {
        val state = DeviceSnapshot.decode(image, 9999, channel)
        assertEquals("Reply", state.answer)
        assertEquals(2L, state.cursor)
        assertThrows(IllegalArgumentException::class.java) { DeviceSnapshot.decode(image, 9998, channel) }
        assertThrows(IllegalArgumentException::class.java) { DeviceSnapshot.decode(image, 9999, ByteArray(16)) }
        for (invalid in listOf(image.copyOf().apply { this[0] = 4 }, image + 0.toByte(), image.copyOf(image.size - 1),
            image.copyOf().apply { this[size - 4] = 127 }, byteArrayOf())) {
            assertThrows(IllegalArgumentException::class.java) { DeviceSnapshot.decode(invalid, 9999, channel) }
        }
    }

    @Test fun olderSnapshotsRestoreWithoutInventingUploads() {
        for (version in 1..3) {
            val old = image.copyOf(image.size - (4 - version) * 4)
            old[3] = version.toByte()
            val state = DeviceSnapshot.decode(old, 9999, channel)
            assertTrue(state.upload.isEmpty())
            assertEquals("Reply", state.answer)
            assertArrayEquals(image, state.encode())
        }
    }

    @Test fun largestAttachmentRoundTripsAndCannotCoexistWithAnEnvelope() {
        val original = ByteArray(5_000_000)
        org.bouncycastle.util.encoders.Hex.decode("89504e470d0a1a0a").copyInto(original)
        val upload = MediaUpload(original).prepare(ByteArray(32)).encode()
        val snapshot = DeviceSnapshot(9999, channel, ByteArray(1984), ByteArray(1216), ByteArray(1312),
            2, ByteArray(0), "x".repeat(5000), "", upload = upload).encode()
        assertTrue(snapshot.size <= 5_100_000)
        val state = DeviceSnapshot.decode(snapshot, 9999, channel)
        assertArrayEquals(upload, MediaUpload.restore(state.upload).encode())
        assertThrows(IllegalArgumentException::class.java) {
            DeviceSnapshot(9999, channel, state.signing, state.receiving, state.identity,
                2, ByteArray(4917), "x", "", upload = upload).encode()
        }
        assertThrows(IllegalArgumentException::class.java) { MediaUpload.restore(upload.copyOf(52)) }
    }

    @Test fun historyDropsOldestAndRejectsTrailingOrMalformedData() {
        val log = InboxLog()
        repeat(30) { log.record("Task " + it, "Reply " + it) }
        val payload = log.encode()
        val restored = InboxLog.decode(payload)
        assertEquals(InboxLog.LIMIT, restored.entries.size)
        assertEquals("Task 29", restored.entries.first().text)
        assertEquals("Task 18", restored.entries.last().text)
        assertThrows(IllegalArgumentException::class.java) { InboxLog.decode(payload + 0.toByte()) }
        assertThrows(IllegalArgumentException::class.java) { InboxLog.decode(payload.copyOf().apply { this[0] = 127 }) }
        assertThrows(IllegalArgumentException::class.java) { InboxLog.Change(byteArrayOf(), "edit") }
    }

    @Test fun freshKeysSurviveSnapshotAndStillVerify() {
        val initial = SealedSession()
        val saved = initial.snapshot()
        val restored = SealedSession(saved)
        saved.fill(0)
        assertArrayEquals(initial.keys, restored.keys)
        val cek = initial.bytes(32)
        val wrapped = initial.wrap(initial.keys.copyOfRange(1984, 3200), "cek", channel, cek)
        assertArrayEquals(cek, restored.unwrap(wrapped, channel))
        initial.verify("session", restored.sign("session", channel), initial.keys.copyOf(1984))
    }
}
