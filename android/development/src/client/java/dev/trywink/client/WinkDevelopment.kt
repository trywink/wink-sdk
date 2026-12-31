package dev.trywink.client

import android.os.Handler
import android.os.Looper
import dev.trywink.Delivery
import dev.trywink.client.InboxLog.Progress
import dev.trywink.DeviceNames
import dev.trywink.Delivery.State
import dev.trywink.LinkRelay
import dev.trywink.PairingTarget
import dev.trywink.Wink
import java.util.concurrent.Executors

/** Started by the private provider in a debuggable app. Restore uses local storage. */
internal object WinkDevelopment {
    private val main = Handler(Looper.getMainLooper())
    private var generation = 0L

    fun prepare(application: android.app.Application) {
        check(Looper.myLooper() == Looper.getMainLooper())
        require(application.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0)
        val transfer = TransferPacker(application.cacheDir)
        MediaUpload.packer = transfer::pack
        val relay = RelayOrigin("https://cloud.trywink.dev")
        clear()
        val current = generation
        val open: (String) -> DeviceJournal = { ProtectedJournal(application, relay.key(it)) }
        fun history(client: DeviceClient) =
            dev.trywink.ConnectionHistory(client.channelId, client.diagnosticId) {
                ProtectedJournal(application, relay.key("0".repeat(32)), visual = true)
            }
        val worker = Executors.newSingleThreadExecutor()
        worker.execute {
            try {
                transfer.cleanup()
                val binding = ChannelBinding(relay.port, open)
                val channel = binding.current()
                val restored = channel?.let { DeviceClient(relay, open).apply { restore(it); connectionHistory = history(this) } }
                main.post {
                    if (current != generation) return@post
                    if (restored != null) Wink.delivery = Exchange(restored, true)
                    Wink.pairingTarget = PairingTarget({ LinkRelay(relay) }) { invitation, previous, attempt ->
                        binding.enrol(previous, attempt) { storage ->
                            val client = DeviceClient(relay, storage)
                            client.enrol(invitation)
                            client.authorize(attempt::active)
                            client.connectionHistory = history(client)
                            Exchange(client, false)
                        }
                    }
                    Wink.changed()
                }
            } catch (_: Exception) {
                // Leave the encrypted copy intact. Do not silently replace an unreadable pairing.
            }
        }
        worker.shutdown()
    }

    fun clear() {
        check(Looper.myLooper() == Looper.getMainLooper())
        generation++
        Wink.delivery?.close()
        Wink.pairingTarget = null
        Wink.delivery = null
        Wink.changed()
    }

    private class Exchange(private val client: DeviceClient, @Volatile private var restored: Boolean) : Delivery, dev.trywink.RecordingDelivery, dev.trywink.FollowUps, dev.trywink.WaitingTask, dev.trywink.HistoryReplies {
        override val supportsStillWithVideo = true
        override val canReplyToHistory get() =
            state in setOf(State.REPLIED, State.READY) && client.canReplyToHistory

        override fun replyTo(entry: dev.trywink.InboxEntry, text: String, image: android.graphics.Bitmap?,
            media: dev.trywink.Recordings?, saved: () -> Unit): Boolean {
            val root = entry.transcript?.root ?: return false
            if (!canReplyToHistory || Wink.delivery !== this || root != entry.threadId ||
                history.firstOrNull { it.threadId == root } !== entry || media?.video != null && image != null) return false
            return submit(text, null, image, saved, continuing = true, recording = media, archive = entry)
        }

        override fun resolve(entry: dev.trywink.InboxEntry) {
            if (Wink.delivery !== this || state == State.REVOKED || history.none { it === entry }) return
            executor.execute {
                val saved = runCatching { client.resolve(entry) }.isSuccess
                main.post {
                    if (Wink.delivery === this) {
                        if (!saved) changeStatus = "Could not save this change."
                        Wink.changed()
                    }
                }
            }
        }

        private var testStatus = ""
        private var checkingHistory: State? = null
        private var checkFailed = false
        override val connectionInfo get(): dev.trywink.ConnectionInfo {
            val hostPresence = client.hostPresence
            val signal = hostPresence.signal()
            val available = !client.revoked && client.blockedUntil == 0L
            val history = client.connectionHistory.takeIf { available }
            val checkedAt = if (available) maxOf(client.checkedAt, history?.at ?: 0L) else 0L
            val online = client.online
            return dev.trywink.ConnectionInfo(
                client.channelId, client.diagnosticId, online, signal != null, signal?.echo == true,
                state in setOf(State.READY, State.REPLIED) && client.canTest && client.online, testStatus,
                resting = restored || checkFailed || (!online && checkedAt > 0L),
                checkedAt = checkedAt, attended = signal?.attended == true, lastHost = history?.last,
                checkingHistory = checkingHistory, checkFailed = checkFailed, connected = hostPresence.connected,
                since = hostPresence.since, reason = signal?.reason, usage = client.usage
            )
        }
        override fun testRoundTrip() {
            if (!connectionInfo.canTest) return
            checkingHistory = state
            state = State.CHECKING
            testStatus = "Testing connection…"
            Wink.changed()
            run {
                reconnect()
                val success = client.roundTrip()
                main.post {
                    if (Wink.delivery === this) {
                        Wink.delivery = Exchange(client, false).apply {
                            testStatus = if (success) "Round trip successful" else "The test did not complete."
                        }
                        close()
                        Wink.changed()
                    }
                }
            }
        }
        override val blockedUntil get() = client.blockedUntil
        override fun checkAccess() {
            if (state !in setOf(State.READY, State.REPLIED, State.ASKING, State.UNAVAILABLE, State.WAITING)) return
            checkingHistory = state.takeIf { it == State.REPLIED || it == State.READY }
            testStatus = ""
            checkFailed = false
            state = State.CHECKING
            Wink.changed()
            run {
                client.refreshAccess()
                val checked = if (client.needsParallelRetry || client.hasUpload || client.hasChange || client.pendingId != null && !client.received) {
                    client.recover(active = { !Thread.currentThread().isInterrupted })
                } else client
                try {
                    checked.refreshPresence()
                } catch (failure: Exception) {
                    // Recovery may have replaced the client. Publish the binding that was retired.
                    if (!checked.revoked) throw failure
                }
                main.post {
                    if (Wink.delivery === this) {
                        Wink.delivery = Exchange(checked, checked.revoked)
                        close()
                        Wink.changed()
                    }
                }
            }
        }
        override val textPolicy get() = client.textPolicy
        private val executor = Executors.newSingleThreadExecutor()
        private var id = client.waitingFor.orEmpty()
        override val waitingTaskId get() = id
        override var state = when {
            client.revoked -> State.REVOKED
            client.blockedUntil > System.currentTimeMillis() -> State.UNAVAILABLE
            client.needsParallelRetry || client.hasUpload || client.hasChange -> State.UNAVAILABLE
            id.isNotEmpty() -> State.WAITING
            client.asking -> State.ASKING
            client.answer.isNotEmpty() -> State.REPLIED
            else -> State.READY
        }
            private set
        override var draftScope = client.draftScope
            private set
        override var question = client.question
            private set
        override var answer = client.answer
            private set

        override var conversation = client.conversation
            private set
        override var choice = client.choice
            private set
        override var options = if (client.asking) client.options else emptyList()
            private set

        override var hasUnavailableTask = client.hasUnavailableTask
            private set
        override var parallel = client.parallel.takeUnless { client.revoked }
            private set
        override var canQueue = client.canQueue
            private set
        override var history = if (!client.revoked) client.listedEntries else buildList {
            // Keep unconfirmed work readable without claiming it was sent, cancelled or completed.
            if (client.waitingFor != null || client.hasUpload) {
                add(dev.trywink.InboxEntry(client.question, "Delivery unavailable", false))
            }
            client.parallel?.let { add(dev.trywink.InboxEntry(it.text, "Delivery unavailable", false)) }
            addAll(client.entries)
        }
            private set
        override var received = client.acceptsFollowUp
            private set
        override var canResend = client.canResend
            private set
        override var progress = progressText()
            private set

        private fun progressText() = when (client.progress) {
            Progress.RECEIVED -> "Received by the computer"
            Progress.WORKING -> "In progress"
            Progress.CANCELLING -> "Sending cancellation"
            Progress.CORRECTING -> "Sending correction"
            Progress.CANCELLED -> "Cancelled"
            Progress.ACTION_FAILED -> "The request failed. The original task is still active."
            Progress.CANCELLATION_SENT -> "Cancellation delivered. The original task has not confirmed cancellation."
            Progress.CORRECTION_SENT -> "Correction delivered"
            Progress.FAILED, Progress.FAILED_ATTACHMENT -> "Task failed"
            Progress.NONE -> ""
        }

        private fun updateActions() {
            hasUnavailableTask = client.hasUnavailableTask
            parallel = client.parallel
            canQueue = client.canQueue
            draftScope = client.draftScope
            choice = client.choice
            conversation = client.conversation
            received = client.acceptsFollowUp
            canResend = client.canResend
            editable = client.editable
            withdrawable = client.withdrawable
            progress = progressText()
        }

        override fun resend() {
            if (state == State.REPLIED && canResend) sendAction { client.resend() }
        }

        override fun followUp(correction: String?) {
            if (state != State.WAITING || !received || id.isEmpty()) return
            val target = id
            sendAction {
                check(client.waitingFor == target)
                client.followUp(correction)
            }
        }

        private fun sendAction(action: () -> String) {
            state = State.SENDING
            changeStatus = ""
            Wink.changed()
            run {
                reconnect()
                val next = action()
                main.post {
                    if (Wink.delivery === this) {
                        id = next
                        question = client.question
                        answer = ""
                        updateActions()
                        state = State.WAITING
                        Wink.changed()
                    }
                }
            }
        }

        override var editable = client.editable
            private set
        override var withdrawable = client.withdrawable
            private set
        override var changeStatus = ""
            private set

        override fun change(value: String?) {
            if (state != State.WAITING || !withdrawable || value != null && !editable) return
            state = State.CHECKING
            Wink.changed()
            run {
                if (restored) client.authorize { !Thread.currentThread().isInterrupted }
                restored = false
                val accepted = client.change(value)
                main.post {
                    if (Wink.delivery === this) {
                        changeStatus = when {
                            !accepted -> "Already delivered. The computer has the instruction."
                            value == null -> "Withdrawn"
                            else -> "Changes saved"
                        }
                        id = client.pendingId.orEmpty()
                        hasUnavailableTask = client.hasUnavailableTask
                        question = client.question
                        history = client.listedEntries
                        editable = accepted && client.editable
                        withdrawable = accepted && client.withdrawable
                        state = if (id.isEmpty()) State.READY else State.WAITING
                        Wink.changed()
                    }
                }
            }
        }

        override var names: DeviceNames? = null
            private set
        override var aliasStatus = ""
            private set
        override var naming = false
            private set

        override fun alias(value: String?, revision: Long) {
            if (client.revoked || naming || value != null && names?.revision != revision) return
            naming = true
            aliasStatus = "Updating…"
            Wink.changed()
            executor.execute {
                var status = ""
                val response = try {
                    // Looking at a name must never submit a pending task.
                    if (restored) client.authorize { !Thread.currentThread().isInterrupted }
                    try {
                        client.names(value, revision)
                    } catch (_: DeviceClient.Conflict) {
                        status = "The name changed. Review it before saving again."
                        client.names()
                    }
                } catch (_: Exception) {
                    status = "Could not update aliases. Try again."
                    null
                }
                main.post {
                    if (Wink.delivery === this) {
                        if (showRevocation()) return@post
                        names = response
                        naming = false
                        aliasStatus = status
                        Wink.changed()
                    }
                }
            }
        }

        private fun reconnect() {
            if (!restored) return
            client.authorize { !Thread.currentThread().isInterrupted }
            if (client.pendingId != null && !client.received) client.retry()
            restored = false
        }

        override fun choose(index: Int): Boolean {
            if (state != State.ASKING || index !in options.indices) return false
            if (choice?.multiple != true) return submit(options[index], index)
            state = State.CHECKING
            run {
                client.toggle(index)
                main.post {
                    if (Wink.delivery === this) {
                        choice = client.choice
                        state = State.ASKING
                        Wink.changed()
                    }
                }
            }
            return true
        }

        override fun answerPicked(): Boolean {
            val active = choice ?: return false
            if (state != State.ASKING || !active.canAnswerWith(textPolicy)) return false
            return submit(active.picked, null, picked = true)
        }

        override fun continueThread(text: String, capture: android.graphics.Bitmap?, saved: () -> Unit): Boolean {
            if (state != State.REPLIED || conversation == null) return false
            return submit(text, null, capture, saved, continuing = true)
        }

        override fun send(text: String, capture: android.graphics.Bitmap?, saved: () -> Unit): Boolean {
            if (state == State.WAITING && canQueue && capture == null) {
                if (text.isBlank() || !textPolicy.accepts(text)) return false
                val context = Wink.metadata
                state = State.SENDING
                run {
                    reconnect()
                    client.enqueue(text, context) {
                        main.post { if (Wink.delivery === this) saved() }
                    }
                    main.post {
                        if (Wink.delivery === this) {
                            updateActions()
                            state = State.WAITING
                            Wink.changed()
                        }
                    }
                }
                return true
            }
            if (state !in setOf(State.READY, State.REPLIED, State.ASKING)) return false
            return submit(text, null, capture, saved)
        }

        override fun sendRecording(text: String, image: android.graphics.Bitmap?, media: dev.trywink.Recordings,
            continuing: Boolean, saved: () -> Unit): Boolean {
            if (state !in setOf(State.READY, State.REPLIED, State.ASKING)) return false
            if (continuing && (state != State.REPLIED || conversation == null)) return false
            if (media.video == null && media.voice == null) return false
            return submit(text, null, image, saved, continuing = continuing, recording = media)
        }

        private fun submit(text: String, option: Int?, capture: android.graphics.Bitmap? = null, saved: () -> Unit = {}, picked: Boolean = false, continuing: Boolean = false, recording: dev.trywink.Recordings? = null,
            archive: dev.trywink.InboxEntry? = null): Boolean {
            if (continuing) {
                val allowed = if (archive == null) client.canContinueCurrent else canReplyToHistory
                if (!allowed) return false
            }
            val destination = if (archive != null) archive.transcript?.root ?: return false else conversation?.root
            val channel = draftScope.channel
            if ((text.isBlank() && capture == null && recording == null) || !textPolicy.accepts(text)) return false
            val context = Wink.metadata
            changeStatus = ""
            options = emptyList()
            question = text
            answer = ""
            state = State.SENDING
            run {
                reconnect()
                val voice = recording?.voice?.let { MediaUpload(it.bytes, MediaUpload.Type.M4A, it.durationMs) }
                val png = capture?.let {
                    val stream = java.io.ByteArrayOutputStream()
                    check(it.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, stream))
                    stream.toByteArray()
                }
                val media = recording?.video?.let {
                    MediaUpload(it.bytes, MediaUpload.Type.MP4, it.durationMs, voice, it.zone, png)
                } ?: png?.let { MediaUpload(it, voice = voice) } ?: voice
                val committed: () -> Unit = { main.post { if (Wink.delivery === this) saved() } }
                val task = when {
                    picked -> client.answerPicked(context)
                    continuing -> {
                        client.selectReply(channel, checkNotNull(destination), archive)
                        client.continueThread(text, media, context, committed)
                    }
                    option == null -> client.send(text, null, media, context, committed)
                    else -> client.choose(option, context)
                }
                main.post {
                    if (Wink.delivery === this) {
                        id = task
                        updateActions()
                        state = State.WAITING
                        Wink.changed()
                    }
                }
            }
            return true
        }

        override fun recover() {
            if (state != State.UNAVAILABLE) return
            state = State.CHECKING
            Wink.changed()
            run {
                val reopened = client.recover(active = { !Thread.currentThread().isInterrupted })
                main.post {
                    if (Wink.delivery === this) {
                        Wink.delivery = Exchange(reopened, false)
                        close()
                        Wink.changed()
                    }
                }
            }
        }

        override fun refresh() {
            val awaitingChoice = state == State.ASKING
            if (!awaitingChoice && state != State.WAITING) return
            state = State.CHECKING
            Wink.changed()
            run {
                reconnect()
                val reply = if (awaitingChoice) client.refreshPrompt() else client.reply(id)
                main.post {
                    if (Wink.delivery === this) {
                        options = if (client.asking) client.options else emptyList()
                        id = client.waitingFor.orEmpty()
                        state = when {
                            client.asking -> State.ASKING
                            reply == null || id.isNotEmpty() -> State.WAITING
                            else -> State.REPLIED
                        }
                        history = client.listedEntries
                        updateActions()
                        if (reply != null || received) changeStatus = ""
                        question = client.question
                        answer = if (id.isNotEmpty() && !client.asking) "" else reply ?: client.answer
                        Wink.changed()
                    }
                }
            }
        }

        private fun showRevocation(): Boolean {
            if (!client.revoked) return false
            Wink.delivery = Exchange(client, true)
            close()
            Wink.changed()
            return true
        }

        private fun run(action: () -> Unit) {
            if (checkFailed) {
                testStatus = ""
                checkFailed = false
            }
            executor.execute {
                try { action() } catch (_: Exception) {
                    main.post {
                        if (Wink.delivery === this) {
                            if (showRevocation()) return@post
                            // A connection check is not a new outgoing instruction.
                            val previous = checkingHistory
                            checkingHistory = null
                            if (previous != null) {
                                checkFailed = true
                                testStatus = if (testStatus.isEmpty()) "Could not check Wink Cloud." else "The test did not complete."
                            }
                            updateActions()
                            state = if (previous != null && client.blockedUntil == 0L) previous else State.UNAVAILABLE
                            Wink.changed()
                        }
                    }
                }
            }
        }

        override fun close() { executor.shutdownNow() }
    }
}
