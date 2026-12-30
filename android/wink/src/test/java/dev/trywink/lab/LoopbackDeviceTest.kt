package dev.trywink.lab

import java.io.File
import dev.trywink.LinkRelay
import org.junit.Assume.assumeTrue
import org.junit.Test

class LoopbackDeviceTest {
    private lateinit var session: File

    private fun awaitState(expected: String) {
        repeat(150) {
            val state = session.resolve("state").readText().trim()
            if (state == expected) return
            check(state != "failed" && state != "stopped")
            Thread.sleep(100)
        }
        error("Timed out waiting for synthetic host")
    }

    @Test fun textToIndependentSwiftHost() {
        val path = System.getenv("WINK_SYNTHETIC_PEER")
        assumeTrue(path != null)
        session = File(checkNotNull(path))
        val afterImage = session.parentFile?.name == "threadImage"
        val png = afterImage || session.parentFile?.name == "png"
        val av = session.parentFile?.name == "av"
        val multipart = av && session.parentFile?.parentFile?.name == "multipart"
        val extension = if (av) checkNotNull(System.getenv("WINK_SYNTHETIC_MEDIA")).also {
            require(it in setOf("m4a", "mp4"))
        } else "png"
        val again = png && session.parentFile?.parentFile?.name == "again"
        val history = session.parentFile?.name in setOf("history63", "history123")
        val follow = session.parentFile?.name == "follow"
        val multi = session.parentFile?.name == "multi"
        val lateEcho = session.parentFile?.parentFile?.name == "late-echo"
        val echo = session.parentFile?.name == "echo72"
        val manual = session.parentFile?.parentFile?.name == "manual-peer"
        val blocked = session.parentFile?.name == "blocked"
        val low = blocked || session.parentFile?.name == "lowText"
        val ask = low || multi || session.parentFile?.name == "ask"
        val monotone = session.parentFile?.parentFile?.name == "monotone"
        val terminal = monotone || session.parentFile?.parentFile?.name == "terminal"
        val batches = session.parentFile?.parentFile?.name == "batches"
        val threaded = png && session.parentFile?.parentFile?.name == "thread"
        val mixed = session.parentFile?.parentFile?.name == "mixed"
        val blank = png && (threaded || mixed || session.parentFile?.parentFile?.name == "blank")
        val refused = ask && session.parentFile?.parentFile?.name == "refusal"
        val split = ask && session.parentFile?.parentFile?.name == "split"
        val decision = session.parentFile?.name == "decision" && (terminal || batches || session.parentFile?.parentFile?.name == "decisions")
        val context = session.parentFile?.name == "context83"
        val duet = session.parentFile?.name == "dual84"
        val reverse = session.parentFile?.name == "reverse85"
        val outdated = session.parentFile?.name == "outdated81"
        val trim = session.parentFile?.parentFile?.name == "trim-peer"
        val queue = trim || session.parentFile?.parentFile?.name == "queue-peer"
        val v3 = session.parentFile?.name == "v3"
        // A disposable peer may write only inside the explicitly selected test directory.
        val peerRoot = File(checkNotNull(System.getenv("WINK_SYNTHETIC_ROOT"))).canonicalFile
        require(peerRoot.isDirectory && peerRoot.parentFile != null)
        require(session.name.matches(Regex("android[0-9]+")))
        require(session.isDirectory && session.absoluteFile == session.canonicalFile)
        require(session != peerRoot && session.toPath().startsWith(peerRoot.toPath()))
        val origin = session.resolve("origin").readText().trim()
        require(origin.matches(Regex("http://127[.]0[.]0[.]1:[0-9]{1,5}")))
        val port = origin.substringAfterLast(':').toInt()
        lateinit var channel: String
        class InterruptedUpload : Exception()
        val journal = object : DeviceJournal {
            var step = 0
            var interrupt = false
            var stopAfterCommit = false
            var reject = false
            var bytes: ByteArray? = null
            override fun read() = bytes?.copyOf()
            override fun create(data: ByteArray) { check(bytes == null); bytes = data.copyOf() }
            override fun update(data: ByteArray) {
                check(bytes != null)
                if (reject) throw InterruptedUpload()
                if (interrupt) {
                    step++
                    // Lose the ETag for PNG. Keep it for audio and video. Fail the envelope commit in both cases.
                    if ((step == 3 && png) || step == 4) throw InterruptedUpload()
                }
                bytes = data.copyOf()
                if (stopAfterCommit) {
                    stopAfterCommit = false
                    throw InterruptedUpload()
                }
                if (interrupt && step in 1..3) throw InterruptedUpload()
            }
        }
        val index = object : DeviceJournal {
            var bytes: ByteArray? = null
            override fun read() = bytes?.copyOf()
            override fun create(data: ByteArray) { check(bytes == null); bytes = data.copyOf() }
            override fun update(data: ByteArray) = error("No replacement without an explicit decision")
        }
        val binding = LabBinding(port) { index }
        check(binding.current() == null)
        var client = LabDevice(port) { channel = it; journal }
        val invitation = if (v3) LinkRelay(port).use { relay ->
            val number = relay.start(session.resolve("code").readText().trim(), "Android").replace(" ", "")
            awaitState("compare")
            if (number != session.resolve("number").readText().trim()) {
                relay.cancel()
                error("Comparison mismatch")
            }
            session.resolve("device-number").writeText(number)
            check(session.resolve("approve").createNewFile())
            relay.confirm()
        } else session.resolve("invitation").readText().trim()
        client.enrol(invitation)
        binding.bind(client.channelId)
        check(binding.current() == channel)
        client.authorize()
        awaitState("enrolled")
        if (duet) {
            val pngFile = session.resolve("expected.png")
            val ext = if (pngFile.isFile) "png" else "mp4"
            val voice = LabMedia(session.resolve("sample.m4a").readBytes(), LabMedia.Type.M4A, 1000)
            val pair = if (pngFile.isFile) LabMedia(pngFile.readBytes(), voice = voice)
                else LabMedia(session.resolve("expected.mp4").readBytes(), LabMedia.Type.MP4, 1000, voice)
            journal.stopAfterCommit = true
            check(runCatching { client.send("Two files", media = pair) }.exceptionOrNull() is InterruptedUpload)
            client = client.recover()
            val id = checkNotNull(client.pendingId)
            awaitState("replied 1")
            check(session.resolve("verified").readText().trim() == "$ext-bytes-equal media 1 messages 0")
            client = LabDevice(port) { journal }.apply { restore(channel); authorize() }
            check(client.reply(id) == "ACK Two files")
            check(client.pendingId == null)
            return
        }
        if (reverse) {
            val first = client.send("First")
            check(client.canQueue)
            journal.stopAfterCommit = true
            check(runCatching { client.enqueue("Second") }.exceptionOrNull() is InterruptedUpload)
            client = client.recover()
            check(!client.canQueue && !client.needsParallelRetry)
            check(client.pendingId == first && client.question == "First" && client.parallel?.text == "Second")
            check(runCatching { client.enqueue("Third") }.isFailure)
            awaitState("replied 1")
            check(client.reply(first) == null)
            check(client.parallel?.reply == "Response received" && client.pendingId == first)
            client = LabDevice(port) { journal }.apply { restore(channel); authorize() }
            check(client.parallel?.reply == "Response received")
            check(session.resolve("release").createNewFile())
            awaitState("replied 2")
            check(client.reply(first) == "ACK First")
            val second = checkNotNull(client.pendingId)
            check(second != first && client.question == "Second")
            client = LabDevice(port) { journal }.apply { restore(channel); authorize() }
            check(client.reply(second) == "ACK Second")
            val restored = LabDevice(port) { journal }.apply { restore(channel) }
            check(restored.pendingId == null && restored.parallel == null)
            check(restored.entries.map { it.text to it.reply } == listOf("Second" to "ACK Second", "First" to "ACK First"))
            return
        }
        if (context) {
            val wink = dev.trywink.Wink
            val defaults = mutableMapOf("build" to "lab", "scene" to "base")
            val first = mutableMapOf("scene" to "Café 👋", "only" to "first")
            wink.defaults(defaults)
            wink.screen(first)
            defaults.clear()
            first.clear()
            val captured = wink.metadata
            wink.screen(emptyMap())
            journal.stopAfterCommit = true
            check(runCatching { client.send("First", metadata = captured) }.exceptionOrNull() is InterruptedUpload)
            val task = checkNotNull(client.pendingId)
            client = client.recover()
            awaitState("replied 1")
            check(client.reply(task) == "ACK First")
            val second = client.send("Second", metadata = wink.metadata)
            check(second != task)
            awaitState("replied 2")
            check(client.reply(second) == "ACK Second")
            wink.defaults(emptyMap())
            check(wink.metadata.isEmpty())
            return
        }
        if (outdated) {
            fun switchVersion(flag: String) {
                check(session.resolve(flag).createNewFile())
                repeat(100) {
                    if (session.resolve("$flag-ready").isFile) return
                    Thread.sleep(100)
                }
                error("Version policy did not change")
            }
            switchVersion("old")
            journal.stopAfterCommit = true
            val note = "Keep draft"
            check(runCatching { client.send(note) }.exceptionOrNull() is InterruptedUpload)
            val task = checkNotNull(client.pendingId)
            session.resolve("expected").writeText(task)
            check(runCatching { client.recover() }.exceptionOrNull() is LabDevice.Suspended)
            check(client.blockedUntil == dev.trywink.UPDATE_NEEDED)
            client = LabDevice(port) { journal }.apply { restore(channel) }
            check(client.blockedUntil == dev.trywink.UPDATE_NEEDED && client.pendingId == task && client.question == note)
            switchVersion("new")
            check(runCatching { client.recover() }.exceptionOrNull() is LabDevice.Suspended)
            check(binding.current() == channel)
            client.refreshAccess()
            client = client.recover()
            check(client.blockedUntil == 0L && client.pendingId == task && client.question == note)
            awaitState("replied 1")
            check(session.resolve("matched").readText().trim() == "yes")
            check(client.reply(task) == "ACK $note")
            check(client.pendingId == null && binding.current() == channel)
            return
        }
        if (echo) {
            check(!client.canTest && runCatching { client.roundTrip() }.isFailure)
            check(client.diagnosticId.matches(Regex("[0-9a-f]{32}")))
            client.refreshAccess()
            for (attempt in 1..10) {
                if (client.canTest) break
                client.refreshPresence()
                Thread.sleep(100)
            }
            check(client.verified && client.canTest)
            if (lateEcho) {
                val words = "Wink test " + java.util.UUID.randomUUID()
                val initial = client.send(words)
                awaitState("replied 1")
                check(client.reply(initial) == "Echo " + words)
                val history = client.entries
                val conversation = client.conversation
                check(!client.roundTrip())
                val restored = client.recover()
                check(restored.entries == history && restored.conversation == conversation && restored.question == words)
                awaitState("replied 2")
                val next = restored.send(words)
                awaitState("replied 3")
                check(restored.reply(next) == "Echo " + words)
                check(restored.entries.size == history.size + 1)
            } else {
                check(client.roundTrip() && client.waitingFor == null)
                awaitState("replied 1")
                val restored = client.recover()
                check(restored.entries.isEmpty() && restored.conversation == null && restored.question.isEmpty())
            }
            return
        }
        if (v3) {
            val names = client.names()
            check(names.device.isEmpty())
            val renamed = client.names(" Demo N\u0303 ", names.revision)
            check(renamed.device == "Demo Ñ" && renamed.revision > names.revision)
            check(runCatching { client.names("stale", names.revision) }.exceptionOrNull() is LabDevice.Conflict)
            check(client.names() == renamed)
            check(client.names("", renamed.revision).device.isEmpty())
        }
        if (low) {
            val bytePlan = System.getenv("WINK_LOW_TEXT") == "bytes"
            val denied = if (bytePlan) "👋👋👋a" else "123456789"
            val valid = "Hola á 👋"
            if (bytePlan) check(client.textPolicy.bytes == 12) else check(client.textPolicy.characters == 8)
            check(client.textPolicy.accepts(valid) && !client.textPolicy.accepts(denied))
            check(runCatching { client.send(denied) }.exceptionOrNull() is IllegalArgumentException)
            check(client.pendingId == null)
            val root = if (manual) {
                val failure = runCatching { client.send(valid) }.exceptionOrNull()
                check(failure is LabDevice.Suspended && failure.until == Long.MAX_VALUE)
                val id = checkNotNull(client.pendingId)
                val restored = LabDevice(port) { journal }.apply { restore(channel) }
                check(restored.pendingId == id && restored.blockedUntil == Long.MAX_VALUE)
                Thread.sleep(1750)
                check(runCatching { restored.recover() }.exceptionOrNull() is LabDevice.Suspended)
                restored.refreshAccess()
                check(restored.blockedUntil == 0L && restored.pendingId == id)
                client = restored.recover()
                check(client.pendingId == id && client.question == valid)
                id
            } else client.send(valid)
            awaitState("replied 1")
            check(client.reply(root) == "Pick a colour")
            val prompt = client.recover()
            check(prompt.textPolicy == client.textPolicy && prompt.asking)
            check(runCatching { prompt.send(denied) }.exceptionOrNull() is IllegalArgumentException)
            check(prompt.asking && prompt.pendingId == null)
            if (blocked) {
                val history = prompt.entries
                val choice = prompt.choice
                val failure = runCatching { prompt.refreshAccess() }.exceptionOrNull()
                check(failure is LabDevice.Suspended && failure.until > System.currentTimeMillis())
                val asleep = LabDevice(port) { journal }.apply { restore(channel) }
                check(asleep.blockedUntil == failure.until && asleep.textPolicy == prompt.textPolicy)
                check(runCatching { asleep.authorize() }.exceptionOrNull() is LabDevice.Suspended)
                check(runCatching { prompt.choose(1) }.exceptionOrNull() is LabDevice.Suspended)
                check(asleep.entries == history && asleep.choice == choice && asleep.asking)
                Thread.sleep(1750)
                prompt.refreshAccess()
                check(prompt.blockedUntil == 0L && prompt.choice == choice && prompt.entries == history)
                check(prompt.textPolicy == client.textPolicy && !prompt.textPolicy.accepts(denied))
            }
            val answer = prompt.choose(1)
            awaitState("replied 2")
            check(prompt.reply(answer) == "Selected Rose")
            return
        }
        val message = if (blank) "" else "Kotlin · Android 🔵"
        if (history) {
            val root = client.send(message)
            val deadline = System.nanoTime() + 530_000_000_000L
            val count = if (session.parentFile?.name == "history123") 123 else 63
            while (client.notes.size < count) {
                check(System.nanoTime() < deadline)
                Thread.sleep(if (count == 63) 13_000 else 4_000)
                check(client.reply(root) == null)
            }
            val expected = (1..count).map { "History " + it.toString().padStart(2, '0') }
            check(client.notes.values.toList() == expected)
            val restored = LabDevice(port) { journal }.apply { restore(channel) }
            check(restored.notes == client.notes)
            restored.authorize()
            check(session.resolve("append").createNewFile())
            awaitState("replied 1")
            check(restored.reply(root) == "ACK " + message)
            check(LabDevice(port) { journal }.apply { restore(channel) }.notes.values.toList() == expected)
            return
        }
        if (decision) {
            val mode = checkNotNull(System.getenv("WINK_DECISION"))
            require(mode in setOf("retry", "cancel", "correct"))
            val original = client.send(message)
            awaitState(if (mode == "retry") "failed-task" else "received")
            val first = client.reply(original)
            val restored = client.recover()
            val next = if (mode == "retry") {
                check(first == "Lab retry" && restored.canResend && restored.pendingId == null)
                restored.resend()
            } else {
                if (monotone) check(restored.progress == InboxLog.Progress.WORKING)
                check(first == null && restored.received && !restored.editable && !restored.withdrawable)
                check(runCatching { restored.change(null) }.isFailure)
                restored.followUp(if (mode == "correct") "Corrected" else null)
            }
            check(next != original)
            val resumed = restored.recover(expectDuplicate = true)
            if (batches) {
                val early = System.getenv("WINK_EARLY") == "1"
                if (early) {
                    awaitState("early")
                    check(resumed.reply(next) == null)
                    check(session.resolve("release").createNewFile())
                }
                val reopened = resumed.recover()
                awaitState("replied 1")
                val expected = if (mode == "cancel") "Cancelled" else "Original result"
                check(reopened.reply(next) == expected)
                val finished = reopened.recover()
                check(finished.waitingFor == null && finished.answer == expected)
                check(finished.entries.any { it.reply == "Original result" })
                check(finished.entries.any { it.reply == "ACK " + if (mode == "correct") "Corrected" else message })
                val following = finished.send("Next")
                awaitState("replied 2")
                check(finished.reply(following) == "ACK Next")
                check(finished.recover().waitingFor == null)
                journal.bytes?.fill(0)
                return
            }
            awaitState("replied 1")
            val expected = when {
                monotone && mode == "correct" -> "Change failed"
                mode == "correct" -> "ACK Corrected"
                else -> "ACK " + message
            }
            check(resumed.reply(next) == expected)
            val finished = resumed.recover()
            check(finished.pendingId == null && !finished.canResend && !finished.received)
            check(finished.progress == when (mode) {
                "cancel" -> InboxLog.Progress.CANCELLATION_SENT
                "correct" -> if (monotone) InboxLog.Progress.ACTION_FAILED else InboxLog.Progress.CORRECTION_SENT
                else -> InboxLog.Progress.NONE
            })
            if (mode != "retry") {
                check(finished.waitingFor == original)
                check(runCatching { finished.send("still active") }.isFailure)
            }
            if (terminal) {
                check(session.resolve("poll-root").createNewFile())
                awaitState("terminal")
                val result = finished.reply(original)
                check(result == if (mode == "cancel") "Cancelled" else "Applied")
                val verified = finished.recover()
                check(verified.waitingFor == null && !verified.canResend)
                check(verified.progress == if (mode == "cancel") InboxLog.Progress.CANCELLED else InboxLog.Progress.NONE)
            }
            journal.bytes?.fill(0)
            return
        }
        val media = if (png || av) {
            val source = checkNotNull(session.parentFile)
            val original = (if (afterImage) checkNotNull(source.parentFile).resolve("png") else source).resolve("sample.$extension")
            original.copyTo(session.resolve(if (png && !afterImage) "expected.png" else original.name))
            LabMedia(original.readBytes(), LabMedia.Type.valueOf(extension.uppercase()), if (av) 1000 else null)
        } else null
        if (multipart) {
            val result = runCatching { client.send(message, media = checkNotNull(media)) }.exceptionOrNull()
            check(result is LabDevice.Suspended)
            val deadline = result.until
            val stopped = LabDevice(port) { journal }.apply { restore(channel) }
            check(stopped.blockedUntil == deadline && stopped.hasUpload && stopped.pendingId == null)
            check(runCatching { stopped.recover() }.exceptionOrNull() is LabDevice.Suspended)
            Thread.sleep((deadline - System.currentTimeMillis()).coerceIn(0, 5000) + 150)
            val fresh = stopped.recover()
            check(fresh.blockedUntil == 0L && !fresh.hasUpload && fresh.pendingId != null)
            awaitState("replied 1")
            check(fresh.reply(checkNotNull(fresh.pendingId)) == "ACK " + message)
            return
        }
        if (again) {
            var committed = false
            journal.reject = true
            check(runCatching { client.send(message, media = checkNotNull(media)) { committed = true } }
                .exceptionOrNull() is InterruptedUpload)
            check(!committed)
            journal.reject = false
            client = client.recover()
            check(client.waitingFor == null && !client.hasUpload)
            val first = client.send(message, media = checkNotNull(media)) { committed = true }
            check(committed)
            awaitState("failed-task")
            check(client.reply(first) == "Try again")
            val retry = client.recover()
            check(retry.canResend)
            val second = retry.resend()
            check(second != first && !retry.canResend)
            val restored = retry.recover(expectDuplicate = true)
            awaitState("replied 2")
            check(session.resolve("verified").readText().trim() == "png-bytes-equal media 2 messages 0")
            check(restored.reply(second) == "ACK " + message)
            check(restored.recover().waitingFor == null)
            return
        }
        if (queue) {
            client.send("Withdraw before delivery")
            journal.stopAfterCommit = true
            check(runCatching { client.change(null) }.exceptionOrNull() is InterruptedUpload)
            client = client.recover()
            check(client.pendingId == null && client.entries.single().withdrawn)
            val original = client.send(if (trim) "ok" else "Replace before delivery")
            check(client.editable)
            journal.stopAfterCommit = true
            check(runCatching { client.change(message) }.exceptionOrNull() is InterruptedUpload)
            if (trim) {
                repeat(2) {
                    check(runCatching { client.recover() }.exceptionOrNull() is IllegalArgumentException)
                    val held = LabDevice(port) { journal }.apply { restore(channel) }
                    check(held.hasChange && held.pendingId == original && held.question == "ok")
                    check(held.textPolicy.characters == 4 && !held.textPolicy.accepts(message))
                }
            }
            client = client.recover()
            check(client.pendingId == original && client.question == message && !client.hasChange)
            check(session.resolve("release").createNewFile())
            awaitState("replied 1")
            check(!client.change("Too late"))
            check(!client.change(null))
            check(session.resolve("verified").readText().trim() == "one withdrawn, one delivered, two text charges")
        }
        if (threaded) {
            val instruction = client.send("Question")
            awaitState("replied 1")
            check(client.reply(instruction) == "Add an image" && client.asking)
        }
        val previousRoot = if (afterImage) {
            val root = client.send("Draft 632")
            awaitState("replied 1")
            check(client.reply(root) == "ACK Draft 632")
            client = client.recover()
            check(client.conversation?.root == root)
            root
        } else null
        val id = if (queue) checkNotNull(client.pendingId) else if (media == null) client.send(message) else {
            journal.interrupt = true
            var reservation = ""
            for (step in 1..4) {
                val failure = runCatching {
                    if (step != 1) client.recover()
                    else if (afterImage) client.continueThread(message, media)
                    else client.send(message, media = media)
                }.exceptionOrNull()
                check(failure is InterruptedUpload && journal.step == step) { "Unexpected result at upload checkpoint $step" }
                val restored = LabDevice(port) { journal }
                restored.restore(channel)
                check(!restored.asking)
                check(restored.hasUpload && restored.pendingId == null && restored.question == message)
                check(runCatching { restored.send("duplicate") }.isFailure)
                val saved = DeviceSnapshot.decode(checkNotNull(journal.read()), port,
                    org.bouncycastle.util.encoders.Hex.decode(channel))
                val current = LabMedia.restore(saved.upload).reservationId
                if (step == 1) check(current.isEmpty())
                if (step == 2) reservation = current.also { check(it.isNotEmpty()) }
                if (step >= 3) check(current == reservation)
                saved.upload.fill(0)
                saved.identity.fill(0)
            }
            journal.interrupt = false
            val completed = client.recover()
            check(!completed.hasUpload)
            checkNotNull(completed.pendingId)
        }
        check(LabBinding(port) { index }.current() == channel)
        check(runCatching { client.recover(active = { false }) }.isFailure)
        var resumed = client.recover(expectDuplicate = true)
        if (split) {
            awaitState("received")
            check(resumed.reply(id) == null && resumed.received)
            resumed = resumed.recover()
            check(resumed.received && session.resolve("release").createNewFile())
        }
        check(resumed.pendingId == id && resumed.question == message)
        if (afterImage) {
            awaitState("replied 2")
            check(session.resolve("verified").readText().trim() == "png-bytes-equal media 1 messages 1")
            check(resumed.reply(id) == "ACK " + message)
            val done = resumed.recover()
            check(done.conversation?.copy(notes = emptyMap()) == dev.trywink.Conversation(checkNotNull(previousRoot), "Draft 632", message))
            check(done.notes.values.single() == "ACK Draft 632")
            return
        }
        if (!threaded) awaitState("replied 1")
        if (threaded) {
            awaitState("replied 2")
            check(session.resolve("verified").readText().trim() == "png-bytes-equal media 1 messages 1")
            check(resumed.reply(id) == "Image received")
            val finished = resumed.recover()
            check(!finished.asking && finished.waitingFor == null && finished.answer == "Image received")
            return
        }
        if (png || av) check(session.resolve("verified").readText().trim() == "$extension-bytes-equal media 1 messages 0")
        if (mixed && blank) {
            check(resumed.reply(id) == null && resumed.received)
            val cancellation = resumed.followUp(null)
            val restarted = resumed.recover(expectDuplicate = true)
            check(restarted.pendingId == cancellation && restarted.progress == InboxLog.Progress.CANCELLING)
            check(restarted.question.isEmpty() && !restarted.hasUpload)
            return
        }
        val expected = if (ask) "Selected Rose" else "ACK " + message
        if (follow) {
            check(resumed.reply(id) == "ACK " + message)
            val root = resumed.recover()
            check(root.conversation?.root == id && root.conversation?.text == message)
            val next = root.continueThread("More")
            check(next != id && !root.withdrawable && root.conversation == null)
            check(runCatching { root.continueThread("More") }.isFailure)
            val replay = root.recover(expectDuplicate = true)
            awaitState("replied 2")
            check(replay.reply(next) == "Continued")
            val finished = replay.recover()
            check(finished.conversation == dev.trywink.Conversation(id, message, "More", mapOf("reply:$next" to "ACK " + message)))
            check(finished.answer == "Continued" && finished.pendingId == null)
            return
        }
        if (multi) {
            check(resumed.reply(id) == "Pick colours")
            val fresh = resumed.recover()
            check(fresh.asking && fresh.choice?.header == "Colour" && fresh.choice?.multiple == true)
            check(runCatching { fresh.answerPicked() }.isFailure && runCatching { fresh.choose(1) }.isFailure)
            check(runCatching { fresh.toggle(3) }.isFailure)
            fresh.toggle(2)
            fresh.toggle(1)
            fresh.toggle(1)
            journal.reject = true
            check(runCatching { fresh.toggle(0) }.exceptionOrNull() is InterruptedUpload)
            check(fresh.choice?.mask == 4)
            journal.reject = false
            val after = fresh.recover()
            check(after.choice?.mask == 4)
            after.toggle(0)
            val picked = after.recover()
            check(picked.choice?.picked == "Blue, Green")
            val next = picked.answerPicked()
            check(runCatching { picked.answerPicked() }.isFailure && runCatching { picked.toggle(1) }.isFailure)
            val retry = picked.recover(expectDuplicate = true)
            check(retry.pendingId == next && retry.choice?.mask == 5 && !retry.asking)
            awaitState("replied 2")
            check(retry.reply(next) == "Selected Blue, Green")
            val done = retry.recover()
            check(done.choice?.resolved == true && done.choice?.mask == 5 && done.waitingFor == null)
            check(runCatching { done.answerPicked() }.isFailure)
            return
        }
        if (ask) {
            check(resumed.reply(id) == "Pick a colour")
            val prompt = LabDevice(port) { journal }
            prompt.restore(channel)
            check(prompt.asking && prompt.options == listOf("Blue", "Rose"))
            check(runCatching { prompt.choose(-1) }.isFailure && runCatching { prompt.choose(2) }.isFailure)
            prompt.authorize()
            val selection = prompt.choose(1)
            check(!prompt.asking && runCatching { prompt.choose(1) }.isFailure)
            val retry = prompt.recover(expectDuplicate = true)
            if (mixed && System.getenv("WINK_REFUSAL") == "late") {
                awaitState("child-failed")
                check(retry.reply(selection) == "Answer refused" && retry.asking)
                val restored = retry.recover()
                check(restored.refreshPrompt() == null && restored.asking)
                check(session.resolve("release").createNewFile())
                awaitState("replied 2")
                check(restored.refreshPrompt() == "Root complete")
                val finished = restored.recover()
                check(!finished.asking && finished.waitingFor == null && finished.progress == InboxLog.Progress.NONE)
                check(finished.entries.take(2).map { it.reply } == listOf("Root complete", "Answer refused"))
                return
            }
            awaitState("replied 2")
            if (mixed) {
                check(retry.reply(selection) == "Root complete")
                val restored = retry.recover()
                check(!restored.asking && restored.waitingFor == null && restored.progress == InboxLog.Progress.NONE)
                check(restored.entries.take(2).map { it.reply } == listOf("Root complete", "Answer refused"))
                return
            }
            if (refused) {
                val retain = System.getenv("WINK_REFUSAL") == "message"
                check(retry.reply(selection) == "Answer refused" && retry.asking == retain)
                val restored = retry.recover()
                check(restored.waitingFor == null && restored.asking == retain)
                return
            }
            check(retry.reply(selection) == expected && !retry.asking)
        } else check(resumed.reply(id, requireDone = v3 || png || av) == expected)
        val finished = resumed.recover()
        check(finished.entries.first().reply == expected)
        if (queue) check(finished.entries.size == 2 && finished.entries.last().withdrawn && finished.entries.first().text == message)
        check(finished.pendingId == null && finished.answer == expected)
        check(runCatching { finished.retry() }.isFailure)
        check(runCatching { LabDevice(port) { journal }.restore("0".repeat(32)) }.isFailure)
        journal.bytes?.fill(0)
    }
}
