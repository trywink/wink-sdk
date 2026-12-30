package dev.trywink

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.view.View
import kotlin.math.min
import kotlin.math.sqrt

/** Draw the requested part of this Activity directly into a bounded bitmap, never a file. */
internal class AppCapture(private val content: View, private val overlay: View) {
    var drawing = false
        private set

    fun snapshot(area: Rect, strokes: (Canvas) -> Unit, video: Boolean = false): Bitmap? {
        if (drawing || !overlay.isLaidOut || area.isEmpty || !Rect(0, 0, overlay.width, overlay.height).contains(area)) return null
        val width = area.width()
        val height = area.height()
        val scale = min(1.0, min(2048.0 / maxOf(width, height), sqrt(1_048_576.0 / width / height)))
        // Draw text directly at the encoder's output resolution, without a second resampling pass.
        val size = if (video) Recording.size(width, height)
            else (width * scale).toInt().coerceAtLeast(1) to (height * scale).toInt().coerceAtLeast(1)
        if (size.first <= 0 || size.second <= 0) return null
        val bitmap = Bitmap.createBitmap(size.first, size.second, Bitmap.Config.ARGB_8888)
        return try {
            val canvas = Canvas(bitmap)
            canvas.scale(bitmap.width.toFloat() / width, bitmap.height.toFloat() / height)
            canvas.translate(-area.left.toFloat(), -area.top.toFloat())
            canvas.save()
            canvas.translate(-overlay.left.toFloat(), -overlay.top.toFloat())
            val background = content.rootView.background
            if (background == null) {
                canvas.drawColor(Color.WHITE)
            } else {
                val position = IntArray(2)
                content.getLocationInWindow(position)
                canvas.save()
                canvas.translate(-position[0].toFloat(), -position[1].toFloat())
                background.draw(canvas)
                canvas.restore()
            }
            drawing = true
            content.draw(canvas)
            canvas.restore()
            strokes(canvas)
            bitmap
        } catch (_: RuntimeException) {
            bitmap.recycle()
            null
        } finally {
            drawing = false
        }
    }
}
