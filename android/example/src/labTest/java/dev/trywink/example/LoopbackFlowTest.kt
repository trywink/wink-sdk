package dev.trywink.example

import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.TextView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.trywink.lab.LoopbackSession
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Runs against a private synthetic peer only, with an explicit lab handshake from the test driver. */
@RunWith(AndroidJUnit4::class)
class LoopbackFlowTest {
    private val files = InstrumentationRegistry.getInstrumentation().targetContext.noBackupFilesDir
    private val sample = "Android · UI 🔵"

    private fun View.all(): Sequence<View> = sequence {
        yield(this@all)
        if (this@all is ViewGroup) for (index in 0 until childCount) yieldAll(getChildAt(index).all())
    }

    private fun waitFor(condition: () -> Boolean) {
        val deadline = SystemClock.elapsedRealtime() + 30000
        while (!condition()) {
            check(SystemClock.elapsedRealtime() < deadline) { "Synthetic UI step timed out" }
            SystemClock.sleep(100)
        }
    }

    private fun ActivityScenario<MainActivity>.until(action: (Sequence<View>) -> Boolean) {
        waitFor {
            var ready = false
            onActivity { activity ->
                val root = activity.findViewById<ViewGroup>(android.R.id.content)
                if (activity.hasWindowFocus()) ready = action(root.all().filter { it.isShown })
            }
            ready
        }
    }

    private fun ActivityScenario<MainActivity>.tap(label: String) = until { views ->
        val target = views.firstOrNull {
            it.isEnabled && it.isClickable && (it.contentDescription == label || (it is TextView && it.text.toString() == label))
        }
        target?.performClick() == true
    }

    private fun ActivityScenario<MainActivity>.enter(value: String) = until { views ->
        val edit = views.filterIsInstance<EditText>().singleOrNull() ?: return@until false
        edit.setText(value)
        true
    }

    private fun ActivityScenario<MainActivity>.shown(label: String) = until { views ->
        views.filterIsInstance<TextView>().any { it.text.toString() == label }
    }

    /** Discard every in-memory SDK object, then open the same Keystore-protected binding. */
    private fun ActivityScenario<MainActivity>.reopenInbox() {
        onActivity { activity ->
            LoopbackSession.prepare(activity.application, BuildConfig.WINK_LOOPBACK_PORT)
        }
        // Restoring the binding keeps Inbox open. Only explicit entry reads the queue.
        shown("Check Wink Cloud")
        shown(sample)
        until { views ->
            val visible = views.toList()
            visible.any { it is TextView && it.text.toString() == "Inbox" } &&
                visible.none { it.contentDescription == "Close Wink" }
        }
        tap("Close panel")
        until { views ->
            val visible = views.toList()
            visible.any { it.contentDescription == "Close Wink" } &&
                visible.none { it.contentDescription == "Close panel" }
        }
        tap("Inbox")
        shown(sample)
    }

    @Test fun compareThenSend() {
        val code = files.resolve("lab-code")
        assumeTrue(code.isFile)
        val digits = code.readText().trim()
        check(code.delete() && digits.matches(Regex("[0-9]{6}")))
        val number = files.resolve("lab-number")
        val approve = files.resolve("lab-approve")
        val replied = files.resolve("lab-replied")
        check(!number.exists() && !approve.exists() && !replied.exists())
        try {
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                scenario.tap("Wink")
                scenario.tap("Wink Cloud")
                scenario.enter(digits)
                var comparison = ""
                scenario.until { views ->
                    val shown = views.filterIsInstance<TextView>().firstOrNull {
                        it.text.toString().matches(Regex("[0-9]{2}( [0-9]{2}){3}"))
                    } ?: return@until false
                    comparison = shown.text.toString().replace(" ", "")
                    true
                }
                number.writeText(comparison)
                waitFor { approve.isFile }
                check(approve.readText().trim() == comparison)
                scenario.tap("They match")
                scenario.shown("Load aliases")
                scenario.tap("Load aliases")
                scenario.tap("Add alias")
                scenario.enter(" Demo N\u0303 ")
                scenario.tap("Save")
                scenario.tap("Demo Ñ")
                scenario.enter("")
                scenario.tap("Save")
                scenario.shown("Add alias")
                scenario.tap("Open local tools")
                scenario.tap("Write")
                scenario.enter(sample)
                scenario.tap("Send")
                scenario.shown("Waiting for a reply")
                scenario.tap("To send · 0")
                scenario.shown("No tasks here")
                scenario.tap("In progress · 1")
                scenario.shown(sample)
                scenario.tap("All · 1")
                waitFor { replied.isFile }
                scenario.reopenInbox()
                scenario.shown("ACK " + sample)
                scenario.reopenInbox()
                scenario.shown("ACK " + sample)
                // No active task remains. Reopening must preserve the resting connection.
                scenario.until { views -> views.any { it is TextView && it.text.startsWith("Last connection · ") } }
                scenario.shown("Check Wink Cloud")
            }
        } finally {
            number.delete()
            approve.delete()
            replied.delete()
        }
    }
}
