package dev.trywink

/** One RMS value per 80 ms at 16 kHz. No PCM is retained between calls. */
internal class VoiceMeter {
    private var energy = 0.0
    private var count = 0

    fun add(samples: ShortArray, emit: (Float) -> Unit) {
        for (sample in samples) {
            val value = sample / 32768.0
            energy += value * value
            if (++count == 1280) {
                val db = 10 * kotlin.math.log10(energy / count)
                emit(((db + 50) / 45).toFloat().coerceIn(0.05f, 1f))
                energy = 0.0
                count = 0
            }
        }
    }
}
