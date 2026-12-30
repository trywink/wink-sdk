package dev.trywink

/** A choice belongs to the authenticated question, never to its position in the inbox. */
internal data class ChoicePrompt(
    val header: String,
    val text: String,
    val options: List<String>,
    val multiple: Boolean,
    val mask: Int,
    val resolved: Boolean
) {
    init {
        require(options.size in 1..8 && mask in 0 until (1 shl options.size))
        require(multiple || Integer.bitCount(mask) <= 1)
    }

    operator fun contains(index: Int) = index in options.indices && (mask and (1 shl index)) != 0

    fun toggled(index: Int): ChoicePrompt {
        require(!resolved && multiple && index in options.indices)
        return copy(mask = mask xor (1 shl index))
    }

    val picked: String get() = options.filterIndexed { index, _ -> index in this }.joinToString(", ")
    fun canAnswerWith(policy: TextPolicy) = !resolved && multiple && mask != 0 && policy.accepts(picked)
    val canAnswer get() = canAnswerWith(TextPolicy.bootstrap)

    companion object {
        /** The caller supplies delivered messages from this thread only. */
        fun superseded(question: String, message: String?, answers: String?): Boolean =
            answers == question || (message != null && message > question)
    }
}
