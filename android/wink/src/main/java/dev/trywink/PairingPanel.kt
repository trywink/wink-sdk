package dev.trywink

import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import java.util.concurrent.Executors

/** The local lab supplies its own explicit port and enrolment operation. */
internal interface PairingExchange : AutoCloseable {
    fun start(code: String, name: String): String
    fun confirm(): String
    fun cancel()
    fun stopPolling()
}

internal class PairingTarget(
    val create: () -> PairingExchange,
    val enrol: (String, String?, PairingAttempt) -> Delivery
)

/** One short-lived panel. The code never goes into the draft or saved view state. */
@android.annotation.SuppressLint("ViewConstructor", "SetTextI18n")
internal class PairingPanel(
    private val ui: NativeStyle,
    private val target: PairingTarget,
    private val dismiss: () -> Unit
) : LinearLayout(ui.activity), AutoCloseable {
    private val main = Handler(Looper.getMainLooper())
    private val previous = Wink.delivery
    private val attempt = PairingAttempt()
    private val worker = Executors.newSingleThreadExecutor()
    private val entry = PairingCode()
    private val field = EditText(context)
    private val boxes = List(6) { ui.label("", 22, ui.ink, ui.semibold).apply { gravity = Gravity.CENTER } }
    private val notice = ui.label("", 14, ui.secondary).apply {
        gravity = Gravity.CENTER
        accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val submit = Runnable {
        entry.ready(SystemClock.uptimeMillis())?.let { code ->
            field.isEnabled = false
            hideKeyboard()
            notice.text = "Checking…"
            perform {
                val exchange = target.create()
                relay = exchange
                if (closed) {
                    exchange.close()
                    return@perform
                }
                val number = exchange.start(code, "Android")
                display { compare(number) }
            }
        }
    }
    @Volatile private var relay: PairingExchange? = null
    @Volatile private var closed = false
    private var editing = false

    init {
        orientation = VERTICAL
        isSaveFromParentEnabled = false
        if (previous == null) code() else {
            check(previous.state == Delivery.State.REVOKED)
            header("Replace connection?")
            row(ui.label("Pairing another channel deletes the previous channel’s tasks from this app, including unsent messages, drafts and attachments. Cancel to keep them.", 15, ui.secondary))
            row(ui.button("Continue") {
                if (!closed && Wink.delivery === previous && previous.state == Delivery.State.REVOKED) {
                    removeAllViews()
                    code()
                }
            }, ui.dp(48))
            row(ui.button("Cancel", true, dismiss), ui.dp(48))
        }
    }

    private fun code() {
        header("Six-digit pairing code")
        val digits = LinearLayout(context).apply {
            gravity = Gravity.CENTER
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        }
        boxes.forEachIndexed { index, box ->
            if (index == 3) digits.addView(ui.label("•", 15, ui.secondary).apply { gravity = Gravity.CENTER }, ui.dp(10), -1)
            digits.addView(box, LayoutParams(0, -1, 1f).apply {
                marginStart = ui.dp(2)
                marginEnd = ui.dp(2)
            })
        }
        field.apply {
            contentDescription = "Six-digit pairing code"
            isSaveEnabled = false
            isSingleLine = true
            setRawInputType(InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD)
            imeOptions = EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or EditorInfo.IME_FLAG_NO_EXTRACT_UI
            background = null
            setTextColor(Color.TRANSPARENT)
            isCursorVisible = false
            textDirection = TEXT_DIRECTION_LTR
            setOnFocusChangeListener { _, _ -> paintBoxes() }
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
                override fun afterTextChanged(s: Editable?) {
                    if (closed || editing || !field.isEnabled) return
                    main.removeCallbacks(submit)
                    val valid = entry.change(s.toString(), SystemClock.uptimeMillis())
                    notice.text = if (valid) "" else "Enter exactly six digits."
                    editing = true
                    if (s.toString() != entry.digits) setText(entry.digits)
                    setSelection(text.length)
                    editing = false
                    paintBoxes()
                    if (entry.digits.length == 6) main.postDelayed(submit, 1000)
                }
            })
        }
        row(FrameLayout(context).apply {
            addView(field, -1, -1)
            addView(digits, -1, -1)
        }, ui.dp(49))
        row(ui.label("On your computer, open Wink, choose the channel and click “Add device”.", 15, ui.secondary)
            .apply { gravity = Gravity.CENTER })
        row(notice)
        paintBoxes()
        field.post {
            if (!closed && field.isAttachedToWindow && field.requestFocus()) {
                context.getSystemService(InputMethodManager::class.java).showSoftInput(field, 0)
            }
        }
    }

    private fun header(title: String) {
        addView(LinearLayout(context).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(ui.label(title, 18, ui.ink, ui.title), LayoutParams(0, -2, 1f))
            addView(ui.action("Close panel", R.drawable.wink_close, ui.ink, dismiss), ui.dp(44), ui.dp(44))
        }, -1, -2)
    }

    private fun row(view: View, height: Int = -2) {
        addView(view, LayoutParams(-1, height).apply { topMargin = ui.dp(16) })
    }

    private fun paintBoxes() {
        boxes.forEachIndexed { index, box ->
            box.text = entry.digits.getOrNull(index)?.toString().orEmpty()
            val active = field.hasFocus() && index == minOf(entry.digits.length, 5)
            box.background = ui.shape(ui.surface, 10).apply {
                setStroke(ui.dp(if (active) 2 else 1), if (active) ui.pink else ui.secondary)
            }
        }
    }

    private fun compare(number: String) {
        clearCode()
        removeAllViews()
        header("Check the number")
        row(ui.label("Do you see this number on your computer?", 16).apply { gravity = Gravity.CENTER })
        row(ui.label(number, 34, ui.ink, ui.semibold).apply {
            gravity = Gravity.CENTER
            isSingleLine = true
            textDirection = TEXT_DIRECTION_LTR
            setAutoSizeTextTypeUniformWithConfiguration(17, 34, 1, android.util.TypedValue.COMPLEX_UNIT_SP)
        })
        row(ui.label("Confirm on both. If it is different, cancel.", 15, ui.secondary).apply { gravity = Gravity.CENTER })
        val match = ui.button("They match") {}.apply {
            background = ui.shape(ui.pink, 24)
            setTextColor(Color.rgb(22, 22, 29))
        }
        match.setOnClickListener {
            match.isEnabled = false
            match.alpha = 0.55f
            notice.text = "Waiting for the other device…"
            perform {
                val reference = checkNotNull(relay).confirm()
                if (closed) return@perform
                val exchange = target.enrol(reference, previous?.draftScope?.channel, attempt)
                // A committed binding belongs to the application even if this activity paused.
                Handler(Looper.getMainLooper()).post {
                    if (Wink.pairingTarget !== target || Wink.delivery !== previous) {
                        exchange.close()
                    } else {
                        previous?.close()
                        Wink.delivery = exchange
                        if (previous != null) Wink.channelChanged()
                        else {
                            if (!closed && isAttachedToWindow) dismiss()
                            Wink.changed()
                        }
                    }
                }
            }
        }
        val cancel = ui.button("Cancel", true, dismiss)
        val available = resources.configuration.screenWidthDp - 72
        val required = cancel.paint.measureText("Cancel") + match.paint.measureText("They match") + ui.dp(72)
        if (required <= ui.dp(minOf(available, 360))) {
            row(LinearLayout(context).apply {
                addView(cancel, LayoutParams(0, ui.dp(48), 1f))
                addView(match, LayoutParams(0, ui.dp(48), 1f).apply { marginStart = ui.dp(8) })
            })
        } else {
            row(cancel, ui.dp(48))
            row(match, ui.dp(48))
        }
        notice.text = ""
        row(notice)
    }

    private fun perform(action: () -> Unit) {
        worker.execute {
            try { action() } catch (_: Exception) {
                display {
                    clearCode()
                    removeAllViews()
                    header("Six-digit pairing code")
                    notice.text = "Pairing unavailable"
                    row(notice)
                }
            }
        }
    }

    private fun display(action: () -> Unit) {
        main.post { if (!closed && isAttachedToWindow) action() }
    }

    private fun hideKeyboard() {
        context.getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(field.windowToken, 0)
    }

    private fun clearCode() {
        field.isEnabled = false
        field.text.clear()
        entry.change("", 0)
        paintBoxes()
    }

    override fun close() {
        if (closed) return
        attempt.cancel()
        closed = true
        main.removeCallbacksAndMessages(null)
        if (field.hasFocus()) hideKeyboard()
        clearCode()
        relay?.stopPolling()
        worker.execute { relay?.cancel() }
        worker.shutdown()
    }
}
