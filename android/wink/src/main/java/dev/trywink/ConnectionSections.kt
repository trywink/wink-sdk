package dev.trywink

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout

internal class ConnectionInfo @JvmOverloads constructor(
    val channel: String, val device: String, online: Boolean, verified: Boolean,
    echo: Boolean, canTest: Boolean, val status: String,
    val resting: Boolean = false, private val checkedAt: Long = 0L, attended: Boolean = false,
    val checkingHistory: Delivery.State? = null, val checkFailed: Boolean = false,
    connected: Boolean? = null, private val since: Long? = null, private val reason: String? = null,
    private val usage: WeeklyUsage? = null, lastHost: LastHost? = null
) {
    val quota get() = usage?.takeIf { it.current() }
    val online = !resting && online
    private val host = connected.takeIf { this.online }
    val reachesComputer = host == true
    val verified = reachesComputer && verified
    val echo = this.verified && echo
    val ready = this.verified && attended && !echo
    val canTest = this.echo && canTest
    private val remembered = lastHost.takeIf { resting && checkedAt > 0L }
    val showsCloud = this.online || (resting && checkedAt > 0L)
    val showsComputer = reachesComputer || (remembered != null && remembered != LastHost.OFFLINE)
    val showsAgent = ready || remembered == LastHost.READY
    val cloudLabel = if (showsCloud) "Online" else if (resting) "Not updated" else "Unknown"
    val computerLabel = when {
        showsComputer -> "Online"
        host == false || remembered == LastHost.OFFLINE -> "Offline"
        else -> "Unknown"
    }
    val agentLabel = when {
        showsAgent -> "Ready"
        this.echo || remembered == LastHost.ECHO -> "Echo · no AI"
        this.verified || remembered == LastHost.QUIET -> "Not listening"
        reachesComputer -> "Checking"
        else -> "Unknown"
    }

    // Match the client's three-minute live window without scheduling a network check.
    fun liveRemaining(now: Long = System.currentTimeMillis()): Long? {
        if (!online || checkedAt <= 0L || checkedAt > now) return null
        return (180_000L - (now - checkedAt)).coerceAtLeast(1L)
    }

    fun notice(now: Long = System.currentTimeMillis()): String? = when {
        resting && checkedAt in 1..now -> "Last connection · " +
            java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM,
                java.text.DateFormat.SHORT).format(java.util.Date(checkedAt))
        resting -> "Not updated"
        !online -> "Connection unknown"
        host == null -> "Connected to Wink Cloud"
        !reachesComputer && since == null -> "Your computer has never connected"
        !reachesComputer -> "Computer offline since " +
            java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM,
                java.text.DateFormat.SHORT).format(java.util.Date(checkNotNull(since)))
        !verified -> "Waiting for agent status"
        echo -> "Echo only"
        ready -> null
        else -> reason?.takeIf { it.isNotBlank() } ?: "Your computer is connected, but the agent is not listening"
    }
}

@SuppressLint("ViewConstructor")
internal class ConnectionSections(
    private val ui: NativeStyle, info: ConnectionInfo, block: String,
    busy: Boolean, check: () -> Unit, test: () -> Unit
) : LinearLayout(ui.activity) {
    private val paper = if (ui.dark) ui.surface else Color.WHITE
    private val accent = Color.parseColor(if (ui.dark) "#FF83B4" else "#CD0055")
    private val sub = if (ui.dark) ui.secondary else Color.rgb(99, 99, 105)
    private fun dp(value: Int) = ui.dp(value)
    private val stacked = resources.configuration.fontScale > 1.3f || resources.configuration.screenWidthDp in 1..339

    private fun section(name: String): LinearLayout {
        val heading = ui.label(name, 16, sub, ui.semibold).apply {
            includeFontPadding = false
            minimumHeight = dp(20)
            gravity = Gravity.CENTER_VERTICAL
            isAccessibilityHeading = true
        }
        addView(heading, LayoutParams(-1, -2).apply {
            topMargin = dp(if (childCount == 0) 0 else 17)
            marginStart = dp(20)
            bottomMargin = dp(10)
        })
        return LinearLayout(context).also {
            it.orientation = VERTICAL
            it.background = ui.shape(paper, 26)
            addView(it, -1, -2)
        }
    }

    private fun LinearLayout.line(view: View) {
        if (childCount > 0) addView(View(context).also { it.setBackgroundColor(if (ui.dark) ui.edge else Color.rgb(229, 229, 234)) },
            LayoutParams(-1, dp(1)).apply { marginStart = dp(20) })
        view.minimumHeight = maxOf(view.minimumHeight, dp(51))
        addView(view, -1, -2)
    }

    private fun LinearLayout.signal(name: String, value: String, color: Int) {
        line(LinearLayout(context).apply {
            orientation = if (stacked) VERTICAL else HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(20), dp(8), dp(20), dp(8))
            val title = ui.label(name, 16).apply { includeFontPadding = false }
            addView(title, if (stacked) LayoutParams(-1, -2) else LayoutParams(0, -2, 1f))
            addView(LinearLayout(context).apply {
                gravity = Gravity.CENTER_VERTICAL
                addView(ui.label(value, 14, sub).apply { includeFontPadding = false })
                addView(View(context).apply { background = ui.shape(color, 5) },
                    LayoutParams(dp(9), dp(9)).apply { marginStart = dp(10) })
            })
        })
    }

    private fun LinearLayout.identity(name: String, value: String, device: Boolean) {
        val below = device || stacked
        val code = ui.label(if (device) value else value.take(8), 13, sub, Typeface.MONOSPACE).apply { includeFontPadding = false }
        line(LinearLayout(context).apply {
            orientation = VERTICAL
            setPadding(dp(20), dp(14), dp(20), dp(if (below) 20 else 14))
            addView(LinearLayout(context).apply {
                gravity = Gravity.CENTER_VERTICAL
                addView(ui.label(name, 16), LayoutParams(0, -2, 1f))
                if (!below) addView(code, -2, -2)
                addView(ui.action(if (device) "Copy device ID" else "Copy project ID", R.drawable.wink_copy, accent) {
                    val clip = ClipData.newPlainText(name, value)
                    if (Build.VERSION.SDK_INT >= 33) clip.description.extras = android.os.PersistableBundle().apply {
                        putBoolean(android.content.ClipDescription.EXTRA_IS_SENSITIVE, true)
                    }
                    context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
                }.apply { setPadding(dp(12), dp(12), dp(12), dp(12)) }, dp(44), dp(44))
            }, -1, -2)
            if (below) addView(code, LayoutParams(-1, -2).apply { topMargin = dp(5) })
        })
    }

    private fun LinearLayout.command(label: String, enabled: Boolean, action: () -> Unit) {
        line(ui.button(label, enabled, action).apply {
            gravity = Gravity.START or Gravity.CENTER_VERTICAL
            typeface = ui.regular
            textSize = 16f
            background = null
            setTextColor(if (enabled) accent else sub)
            if (!enabled) alpha = 0.62f
            setPadding(dp(20), dp(10), dp(20), dp(10))
        })
    }

    init {
        orientation = VERTICAL
        section("Connection").apply {
            signal("Wink Cloud", info.cloudLabel, if (info.showsCloud) ui.success else ui.iconMuted)
            signal("Computer", info.computerLabel, if (info.showsComputer) ui.success else ui.warning)
            signal("Agent", info.agentLabel, if (info.showsAgent) ui.success else ui.warning)
            if (info.resting) info.notice()?.let { notice ->
                line(ui.label(notice, 14, sub).apply { setPadding(dp(20), dp(10), dp(20), dp(10)) })
            }
            if (block.isNotEmpty()) line(ui.label(block, 16).apply {
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(20), dp(10), dp(20), dp(10))
            })
        }
        section("Account").apply {
            identity("Project", info.channel, false)
            identity("Device ID", info.device, true)
        }
        section("Test").apply {
            command("Check Wink Cloud", !busy, check)
            command("Test round trip", !busy && info.canTest, test)
        }
        addView(ui.label("The test sends a control message to Echo on your computer without screenshots or files.", 13, sub),
            LayoutParams(-1, -2).apply { setMargins(dp(20), dp(6), dp(20), 0) })
        if (info.status.isNotEmpty()) addView(ui.label(info.status, 14, ui.ink).apply {
            accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
            setPadding(dp(20), dp(10), dp(20), 0)
        })
    }
}
