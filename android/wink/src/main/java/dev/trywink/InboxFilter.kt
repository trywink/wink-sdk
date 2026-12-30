package dev.trywink

/** A single active instruction plus the recent results stored on this device. */
internal enum class InboxFilter(val label: String) {
    ALL("All"), OUTBOX("To send"), ACTIVE("In progress");

    fun count(state: Delivery.State, saved: Int): Int {
        val queued = state == Delivery.State.SENDING || state == Delivery.State.UNAVAILABLE
        val active = state == Delivery.State.WAITING || state == Delivery.State.CHECKING || state == Delivery.State.ASKING
        return when (this) {
            ALL -> saved + if (queued || active && state != Delivery.State.ASKING) 1 else 0
            OUTBOX -> if (queued) 1 else 0
            ACTIVE -> if (active) 1 else 0
        }
    }
}
