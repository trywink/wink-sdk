package dev.trywink

import android.app.Activity
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Path
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.TextView
import kotlin.math.roundToInt

/** The overlay owns its typography and colors, independent of the host theme. */
internal class NativeStyle(val activity: Activity) {
    val dark = activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    private fun tone(light: String, night: String) = Color.parseColor(if (dark) night else light)
    val bg = tone("#FFFFFF", "#16161D")
    val surface = tone("#F4F1EC", "#23232B")
    val muted = tone("#E6E0D7", "#3A3A45")
    val edge = tone("#E4DFD7", "#34343F")
    val ink = tone("#16161D", "#FFF6EF")
    val secondary = tone("#5C5A57", "#A7A3AE")
    val iconMuted = tone("#77736E", "#8F8B99")
    val success = tone("#16A34A", "#4ADE80")
    val warning = tone("#D97706", "#FBBF24")
    val pink = Color.rgb(255, 61, 139)
    val regular = face("Inter-Regular")
    val semibold = face("Inter-SemiBold")
    val title = face("SpaceGrotesk-Bold")
    private fun face(name: String) = Typeface.createFromAsset(activity.assets, "dev.trywink/$name.ttf")
    fun dp(value: Int) = (value * activity.resources.displayMetrics.density).roundToInt()

    fun shape(color: Int, radius: Int, outline: Boolean = false) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(radius).toFloat()
        if (outline) setStroke(dp(1), edge)
    }

    fun label(value: String, size: Int, color: Int = ink, face: Typeface = regular) = TextView(activity).apply {
        text = value
        setTextColor(color)
        textSize = size.toFloat()
        typeface = face
        gravity = Gravity.CENTER_VERTICAL
    }

    fun preview(image: Bitmap) = ImageView(activity).apply {
        setImageBitmap(image)
        scaleType = ImageView.ScaleType.FIT_CENTER
        contentDescription = "Capture preview"
        visibility = View.GONE
    }

    fun thumbnail(image: Bitmap, preview: ImageView): ImageView =
        object : ImageView(activity) {
            private val border = Path()
            override fun onDraw(canvas: Canvas) {
                val inset = dp(4).toFloat()
                val radius = dp(10).toFloat()
                border.rewind()
                border.addRoundRect(inset, inset, width - inset, height - inset, radius, radius, Path.Direction.CW)
                val checkpoint = canvas.save()
                canvas.clipPath(border)
                super.onDraw(canvas)
                canvas.restoreToCount(checkpoint)
            }
        }.apply {
            setImageBitmap(image)
            scaleType = ImageView.ScaleType.CENTER_CROP
            contentDescription = "Local capture"
            isFocusable = true
            setPadding(dp(4), dp(4), dp(4), dp(4))
            cropToPadding = true
            setOnClickListener {
                preview.visibility = if (preview.visibility == View.GONE) View.VISIBLE else View.GONE
            }
        }

    fun closePanel(icon: Int = R.drawable.wink_close, close: () -> Unit) =
        action("Close panel", icon, run = close).apply {
            background = android.graphics.drawable.InsetDrawable(shape(surface, 18), dp(4))
            scaleType = ImageView.ScaleType.FIT_CENTER
            setPadding(dp(12), dp(12), dp(12), dp(12))
        }

    fun action(name: String, icon: Int, tint: Int? = ink, run: () -> Unit) = ImageButton(activity).apply {
        contentDescription = name
        tooltipText = name
        background = null
        setPadding(0, 0, 0, 0)
        setImageResource(icon)
        if (tint != null) setColorFilter(tint)
        isFocusable = true
        setOnClickListener { run() }
        foreground = android.graphics.drawable.RippleDrawable(
            android.content.res.ColorStateList.valueOf(0x33777777), null, shape(Color.WHITE, 32)
        )
    }

    fun button(name: String, enabled: Boolean = true, run: () -> Unit) = label(name, 14, if (enabled) ink else secondary, semibold).apply {
        gravity = Gravity.CENTER
        setPadding(dp(14), 0, dp(14), 0)
        background = shape(if (enabled) bg else muted, 24, enabled)
        isEnabled = enabled
        if (enabled) {
            isFocusable = true
            setOnClickListener { run() }
        } else importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    }
}
