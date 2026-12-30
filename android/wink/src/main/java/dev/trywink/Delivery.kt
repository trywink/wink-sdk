package dev.trywink

import java.time.Duration
import java.time.Instant

internal data class Conversation @JvmOverloads constructor(
    val root: String, val text: String, val message: String, val notes: Map<String, String> = emptyMap()
)
internal data class InboxEntry(val text: String, val reply: String, val withdrawn: Boolean) {
    enum class Result(val label: String, val symbol: String, val heading: String = label) {
        UNKNOWN("History", "…", "Details"),
        REPLIED("Reply ready", "✓", "Answer"),
        COMPLETED("Completed without a reply", "–"),
        FAILED("Failed", "!"),
        CANCELLED("Cancelled", "–"),
        WITHDRAWN("Withdrawn", "–"),
        QUESTION("Question", "?");

        companion object {
            fun classify(state: String?, cancelled: Boolean, kind: String?, hasText: Boolean): Result = when {
                state == "failed" -> if (cancelled) CANCELLED else FAILED
                kind == "question" -> QUESTION
                hasText && (kind == "reply" || state == "done") -> REPLIED
                state == "done" -> COMPLETED
                else -> UNKNOWN
            }
        }
    }

    // Present only on the secondary, in-flight row. Display text is not protocol state.
    enum class ParallelState { QUEUED, ACTIVE, FINISHED }
    var parallelState: ParallelState? = null
    var threadId: String? = null
    // Captured only after the receipt for this root passed validation.
    var transcript: Conversation? = null
    val resumable get() = !withdrawn && (result == Result.REPLIED || result == Result.CANCELLED)
    @Volatile var followUp = false
    var result = if (withdrawn) Result.WITHDRAWN else Result.UNKNOWN
    // A verified receipt may supply an exact time. Older journals have no such field.
    var completedAt: Instant? = null

    fun summary(now: Instant = Instant.now()): String {
        val plain = result.label
        if (result != Result.REPLIED) return plain
        val completed = completedAt ?: return plain
        val age = Duration.between(completed, now)
        return when {
            age.isNegative -> plain
            age.toMinutes() == 0L -> "$plain · just now"
            age.toHours() == 0L -> "$plain · ${age.toMinutes()}m ago"
            age.toDays() == 0L -> "$plain · ${age.toHours()}h ago"
            else -> "$plain · ${age.toDays()}d ago"
        }
    }
}

// Non-date sentinel in the journal's existing access gate, distinct from inactive.
internal const val UPDATE_NEEDED = Long.MAX_VALUE - 1

internal interface HistoryReplies {
    val canReplyToHistory: Boolean
    fun replyTo(entry: InboxEntry, text: String, image: android.graphics.Bitmap?, media: Recordings?, saved: () -> Unit): Boolean
}

internal interface FollowUps {
    fun resolve(entry: InboxEntry)
}

/** Calls from the panel are on the main thread. */
internal interface Delivery : AutoCloseable {
    enum class State { READY, SENDING, WAITING, CHECKING, ASKING, REPLIED, UNAVAILABLE, REVOKED }
    val connectionInfo: ConnectionInfo?
    fun testRoundTrip()
    val blockedUntil: Long
    fun checkAccess()
    val textPolicy: TextPolicy
    val draftScope: DraftScope
    val state: State
    val parallel: InboxEntry? get() = null
    // Snapshot taken on the main thread. Access checks and recovery use CHECKING even with no task.
    val hasUnavailableTask: Boolean get() = false
    val canQueue: Boolean get() = false
    val question: String
    val answer: String
    val options: List<String>
    val conversation: Conversation?
    fun continueThread(text: String, capture: android.graphics.Bitmap?, saved: () -> Unit): Boolean
    val choice: ChoicePrompt?
    fun answerPicked(): Boolean
    fun choose(index: Int): Boolean
    fun send(text: String, capture: android.graphics.Bitmap? = null, saved: () -> Unit): Boolean
    val history: List<InboxEntry>
    val received: Boolean
    val canResend: Boolean
    val progress: String
    fun resend()
    fun followUp(correction: String?)
    val editable: Boolean
    val withdrawable: Boolean
    val changeStatus: String
    fun change(value: String?)
    val names: DeviceNames?
    val aliasStatus: String
    val naming: Boolean
    fun alias(value: String? = null, revision: Long = 0)
    fun recover()
    fun refresh()
}

/** The transport keeps the same task ID even when two waiting rows have identical text. */
internal interface WaitingTask {
    val waitingTaskId: String
}

internal data class WaitingTarget(val id: String, val received: Boolean) {
    fun matches(currentId: String?, acknowledged: Boolean, state: Delivery.State): Boolean =
        state == Delivery.State.WAITING && id.isNotEmpty() && id == currentId && received == acknowledged
}

/** The current exchange can change while a card is open. Address pages by root, never by row number. */
internal class ConversationPage(val thread: Conversation, val entry: InboxEntry?) {
    val root get() = thread.root
    val archived get() = entry != null
}

// A task in To send may still be open. It is not a destination for the conversation arrows.
internal fun Delivery.queuedConversation(root: String?): Conversation? =
    conversation?.takeIf {
        it.root == root && state != Delivery.State.REVOKED &&
            InboxFilter.OUTBOX.count(connectionInfo?.checkingHistory ?: state, 0) != 0
    }

internal fun Delivery.pages(): List<ConversationPage> {
    if (state == Delivery.State.REVOKED) return emptyList()
    val live = conversation
    val seen = mutableSetOf<String>()
    val pages = mutableListOf<ConversationPage>()
    if (live != null) {
        seen.add(live.root)
        if (queuedConversation(live.root) == null) pages.add(ConversationPage(live, null))
    }
    for (row in history) {
        val root = row.threadId ?: continue
        if (!seen.add(root)) continue
        val archive = row.transcript ?: continue
        if (row.resumable && archive.root == root) {
            pages.add(ConversationPage(archive, row))
        }
    }
    return pages.sortedBy { page ->
        when {
            !page.archived && state == Delivery.State.ASKING -> 0
            (page.entry ?: history.firstOrNull { it.threadId == page.root })?.followUp == true -> 1
            !page.archived && state == Delivery.State.WAITING -> 2
            else -> 3
        }
    }
}

internal fun Delivery.pendingCount(): Int {
    if (state == Delivery.State.REVOKED) return 0
    val current = when (connectionInfo?.checkingHistory ?: state) {
        Delivery.State.SENDING, Delivery.State.WAITING, Delivery.State.ASKING -> true
        Delivery.State.UNAVAILABLE, Delivery.State.CHECKING -> hasUnavailableTask
        else -> false
    }
    val second = parallel?.parallelState
    return (if (current) 1 else 0) + (if (second != null && second != InboxEntry.ParallelState.FINISHED) 1 else 0)
}

internal fun countLabel(name: String, pending: Int, api: Int): String =
    if (api < 30 && pending > 0) "$name, $pending" else name
