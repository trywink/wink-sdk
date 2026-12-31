package dev.trywink

/** The IDs are local routing information only. Saved cards retain their destination and never cross channels. */
internal data class DraftScope(val channel: String, val thread: String? = null, val question: String? = null) {
    init { require((thread == null) == (question == null)) }

    // A reply stays bound to its question during refresh, upload and recovery.
    fun canEdit(state: Delivery.State): Boolean =
        if (question == null) state != Delivery.State.ASKING else state == Delivery.State.ASKING
}

/** At most the general draft and one unanswered question survive while the activity is foregrounded. */
internal class DraftStore<Image, Stroke> {
    class Draft<Image, Stroke> {
        var editing: DrawingDrafts.Card? = null
        var text = ""
        var photo: Image? = null
        var media: Recordings? = null
        val paths = mutableListOf<Stroke>()

        fun clear() {
            editing = null
            text = ""
            photo = null
            media = null
            paths.clear()
        }

        fun saved(value: String, image: Image?): Boolean {
            if (text != value || photo !== image) return false
            clear()
            return true
        }
    }

    private val general = Draft<Image, Stroke>()
    private var response: Draft<Image, Stroke>? = null
    var scope: DraftScope? = null
        private set
    val current get() = response ?: general

    fun editing(card: DrawingDrafts.Card) = general.editing == card || response?.editing == card

    fun select(next: DraftScope?) {
        if (scope == next) return
        if (scope?.channel != next?.channel) general.clear()
        response?.clear()
        response = if (next?.question == null) null else Draft()
        scope = next
    }

    fun clear() {
        general.clear()
        response?.clear()
        response = null
        scope = null
    }
}

/** Only foreground drafts for the current channel and retained threads. */
internal class ReplyDrafts<Image, Stroke> {
    private var channel: String? = null
    private val byRoot = mutableMapOf<String, DraftStore<Image, Stroke>>()

    fun editing(card: DrawingDrafts.Card) = byRoot[card.root]?.editing(card) == true

    fun retain(next: String?, roots: Set<String>) {
        if (next != channel) clear()
        channel = next
        for (root in byRoot.keys - roots) byRoot.remove(root)?.clear()
    }

    fun select(scope: DraftScope, root: String): DraftStore<Image, Stroke> {
        check(scope.channel == channel && scope.question == null)
        return byRoot.getOrPut(root) { DraftStore() }.apply { select(scope) }
    }

    fun clear() {
        byRoot.values.forEach { it.clear() }
        byRoot.clear()
        channel = null
    }
}
