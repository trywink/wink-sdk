package dev.trywink.example

import android.os.SystemClock
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.WindowManager
import android.webkit.WebView
import android.widget.Button
import android.widget.FrameLayout
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.trywink.Wink
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class OverlayTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    @Test
    fun onlyOneOverlayReceivesTouchesAndItLeavesWhenPaused() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val view = overlay(scenario)
            scenario.onActivity { activity ->
                Wink.start(activity.application)
                val root = activity.findViewById<FrameLayout>(android.R.id.content)
                assertEquals(2, root.childCount)
                tap(root, root.width / 2f, root.height / 2f)
            }
            instrumentation.waitForIdleSync()
            scenario.onActivity { activity ->
                val root = activity.findViewById<FrameLayout>(android.R.id.content)
                val button = (root.getChildAt(0) as FrameLayout).getChildAt(0) as Button
                assertEquals(activity.getString(R.string.count, 1), button.text)
            }
            scenario.moveToState(Lifecycle.State.CREATED)
            instrumentation.runOnMainSync { assertFalse(view.isAttachedToWindow) }
            scenario.moveToState(Lifecycle.State.RESUMED)
            assertNotSame(view, overlay(scenario))
        }
    }

    @Test
    fun backClosesConnectionsAndKeepsTheHostActivity() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val view = overlay(scenario)
            until(view, "opt('mark').title === 'Wink · Connections'")
            val center = JSONArray(evaluate(view, """(() => {
                const rect = opt('mark').getBoundingClientRect();
                return [(rect.left + rect.width / 2) / innerWidth, (rect.top + rect.height / 2) / innerHeight];
            })()"""))
            scenario.onActivity { activity ->
                val root = activity.findViewById<FrameLayout>(android.R.id.content)
                tap(root, view.left + center.getDouble(0).toFloat() * view.width, view.top + center.getDouble(1).toFloat() * view.height)
            }
            until(view, "root.querySelector('.connections').open")
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
            until(view, "!root.querySelector('.connections').open")
            assertEquals(Lifecycle.State.RESUMED, scenario.state)
        }
    }

    @Test
    fun screenReplacesMetadataIncludingAnExplicitClear() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val view = overlay(scenario)
            evaluate(view, """(() => {
                const original = window.WinkAndroid.onmessage;
                window.WinkAndroid.onmessage = event => {
                    if (typeof event.data === 'string' && event.data.startsWith('{')) {
                        window.lastMetadata = JSON.parse(event.data).metadata;
                    }
                    original(event);
                };
                return true;
            })()""")
            scenario.onActivity { Wink.screen(mapOf("screen" to "Editor")) }
            until(view, "window.lastMetadata?.screen === 'Editor'")
            scenario.onActivity { Wink.screen(emptyMap()) }
            until(view, "Object.keys(window.lastMetadata).length === 0")
        }
    }

    @Test
    fun secureActivityRefusesTheCaptureAndNormalActivityCanReviewIt() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val view = overlay(scenario)
            scenario.onActivity { it.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE) }
            capture(view)
            until(view, "!root.querySelector('.record-error').hidden")
            assertEquals("false", evaluate(view, "!!root.querySelector('.compose.shown')"))
            scenario.onActivity { it.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
            capture(view)
            until(view, "!!root.querySelector('.compose.shown')")
            assertEquals("\"Capture ready\"", evaluate(view, "root.querySelector('#compose-title').textContent"))
            evaluate(view, "(opt('discard').click(), true)")
        }
    }

    private fun overlay(scenario: ActivityScenario<MainActivity>): WebView {
        lateinit var view: WebView
        scenario.onActivity { activity ->
            val root = activity.findViewById<FrameLayout>(android.R.id.content)
            view = root.getChildAt(root.childCount - 1) as WebView
            assertFalse(view.settings.allowContentAccess)
            assertFalse(view.settings.allowFileAccess)
        }
        until(view, "!!root.querySelector('.mark')")
        return view
    }

    private fun tap(root: FrameLayout, x: Float, y: Float) {
        val time = SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val event = MotionEvent.obtain(time, SystemClock.uptimeMillis(), action, x, y, 0)
            try {
                assertTrue(root.dispatchTouchEvent(event))
            } finally {
                event.recycle()
            }
        }
    }

    private fun capture(view: WebView) {
        evaluate(view, "(opt('capture').click(), opt('zone-whole').click(), true)")
    }

    private fun until(view: WebView, condition: String) {
        val deadline = SystemClock.elapsedRealtime() + 15_000
        while (SystemClock.elapsedRealtime() < deadline) {
            if (evaluate(view, condition) == "true") return
            SystemClock.sleep(50)
        }
        throw AssertionError("WebView did not reach $condition")
    }

    private fun evaluate(view: WebView, expression: String): String {
        val result = ArrayBlockingQueue<String>(1)
        val script = """
            (() => {
              const root = document.querySelector('#wink-root')?.shadowRoot;
              const opt = key => root.querySelector('[data-option=' + key + ']');
              return !!root && ($expression);
            })()
        """.trimIndent()
        instrumentation.runOnMainSync { view.evaluateJavascript(script) { result.offer(it) } }
        return result.poll(5, TimeUnit.SECONDS) ?: throw AssertionError("No JavaScript response")
    }
}
