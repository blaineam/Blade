package com.wemiller.blade

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import androidx.webkit.WebViewFeature
import java.util.Base64
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeFalse
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TestWatcher
import org.junit.rules.Timeout
import org.junit.runner.Description
import org.junit.runner.RunWith

/**
 * Runs the real app (the `direct` debug build) on an emulator in the QA environment, never on the host Mac.
 * The same cases as the Apple UI tests, plus the licence-key paths Android has instead of a store (pasting a key,
 * the `blade://license` link), a WebAssembly tool and a file download through the system save dialog.
 *
 * Page content is read and clicked with JavaScript in the page. WebView refreshes its accessibility tree lazily, so UiAutomator
 * saw stale text (a paywall that stayed "visible" after unlocking, a status line that never showed); it is used only for native
 * widgets (the key dialog, the system save dialog).
 */
@RunWith(AndroidJUnit4::class)
class BladeAppTest {
    private val device: UiDevice = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val pkg = "com.wemiller.blade.direct"
    private val paywall = "This tool is part of Blade Pro"

    /** The site needs web message listeners and document-start scripts; an older WebView must show the update message instead. */
    private val webViewReady = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
        WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)

    @get:Rule val timeout: Timeout = Timeout.seconds(300)
    /** Evidence for stalls: while a test runs, log the app's main-thread stack whenever it has not moved for 3 s (tag BladeQA, in app-log.txt). */
    @get:Rule val mainThreadWatch = object : TestWatcher() {
        @Volatile private var running = false
        override fun starting(d: Description) {
            running = true
            val main = android.os.Looper.getMainLooper().thread
            Thread {
                var last = ""; var same = 0
                while (running) {
                    val top = main.stackTrace.take(14).joinToString(" < ") { "${it.className.substringAfterLast('.')}.${it.methodName}" }
                    if (top == last && !top.contains("MessageQueue.nativePollOnce")) { same++; if (same == 3 || same % 10 == 0) android.util.Log.w("BladeQA", "main thread stuck ${same}s in ${d.methodName}: $top") } else { same = 0; last = top }
                    Thread.sleep(1_000)
                }
            }.apply { isDaemon = true; start() }
        }
        override fun finished(d: Description) { running = false }
    }

    @get:Rule val onFail = object : TestWatcher() {
        override fun failed(e: Throwable?, d: Description) {
            device.takeScreenshot(java.io.File("/sdcard/Download/fail-${d.methodName}.png"))
            device.dumpWindowHierarchy(java.io.File("/sdcard/Download/fail-${d.methodName}.xml"))
        }
    }

    // No force-stop and no pressHome between tests: instrumentation runs inside the app's process (stopping it kills the run), and hiding the
    // window made the emulator's software GPU stall the app's render thread (ANR in HardwareRenderer.setStopped).

    private fun launch(path: String? = null, pro: Boolean = false, data: Uri? = null, fresh: Boolean = true) {
        val previousDocument = js("performance.timeOrigin")
        val intent = (if (data != null) Intent(Intent.ACTION_VIEW, data) else context.packageManager.getLaunchIntentForPackage(pkg)!!)
            .setPackage(pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)  // no CLEAR_TASK: the live singleTask activity gets onNewIntent and resets itself
        if (path != null) intent.putExtra("start_path", path)
        if (pro) intent.putExtra("pro_unlocked", true) else if (fresh) intent.putExtra("fresh_install", true)
        // A cold start right after the previous test's teardown occasionally loses the launch on slower images: ask once more.
        var shown = false
        for (attempt in 1..2) {
            context.startActivity(intent)
            shown = device.wait(Until.hasObject(By.pkg(pkg).depth(0)), 45_000)
            if (shown) break
        }
        assertTrue("app did not come to the front", shown)
        // The live activity reloads in place (onNewIntent), so wait for a new document: the old page's text must never satisfy a check.
        if (data == null) assertTrue("the page never reloaded", waitFor(60_000, "a new document") { js("performance.timeOrigin").let { it != null && it != "null" && it != previousDocument } })
    }

    /** Runs JavaScript in the page; the result comes back JSON-encoded, or null when no activity is showing or it timed out. */
    private fun js(expr: String): String? {
        var activity: MainActivity? = null
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            activity = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).firstOrNull() as? MainActivity
        }
        val page = activity ?: return null
        val done = CountDownLatch(1)
        var out: String? = null
        page.runOnUiThread { page.pageForTest().evaluateJavascript(expr) { out = it; done.countDown() } }
        return if (done.await(10, TimeUnit.SECONDS)) out else null
    }

    private fun waitFor(timeout: Long = 60_000, what: String = "condition", check: () -> Boolean): Boolean {
        val end = System.currentTimeMillis() + timeout
        while (System.currentTimeMillis() < end) { if (check()) return true; Thread.sleep(700) }
        InstrumentationRegistry.getInstrumentation().let { android.util.Log.w("BladeQA", "timed out waiting for $what; page text: ${js("document.body.innerText.slice(0,300)")}") }
        return false
    }

    private fun hasText(text: String) = js("document.body.innerText.includes(${org.json.JSONObject.quote(text)})") == "true"
    private fun waitText(text: String, timeout: Long = 60_000) = waitFor(timeout, "text '$text'") { hasText(text) }
    private fun waitGone(text: String, timeout: Long = 20_000) = waitFor(timeout, "text '$text' to go") { js("document.body.innerText.includes(${org.json.JSONObject.quote(text)})") == "false" }
    private fun clickButton(label: String) = js("[...document.querySelectorAll('button,a')].find(b => b.textContent.trim() === ${org.json.JSONObject.quote(label)})?.click()")
    private fun exampleOutput() = js("[...document.querySelectorAll('textarea,pre,output,.io')].map(e => e.value ?? e.textContent).join('|')").orEmpty()

    /** Clicks "Try an example" until the tool has produced output (a click before the page's handlers attach is lost). */
    private fun runExample(contains: String): Boolean {
        for (attempt in 1..6) {
            clickButton("Try an example")
            if (waitFor(15_000, "example output (attempt $attempt)") { exampleOutput().contains(contains) }) return true
        }
        return false
    }

    // Unlocked cases use a light Pro tool (robots.txt Tester): the Image Optimizer's own page is heavy enough that the emulator's software renderer
    // stalls the main thread past the ANR limit, which says nothing about Blade. The paywall page (any Pro tool, locked) is light.
    @Test fun oldWebViewFailsClosed() {
        assumeFalse(webViewReady)
        launch("/image-optimize/")
        assertNotNull("must show the update message", device.wait(Until.findObject(By.textContains("WebView")), 30_000))
        assertTrue(device.findObject(By.textContains("Unlock Blade Pro")) == null)
    }

    @Test fun homeLoadsFromTheBundle() {
        assumeTrue(webViewReady)
        launch()
        assertTrue("home never rendered", waitText("Search tools"))
    }

    @Test fun freeToolOpensDirectly() {
        assumeTrue(webViewReady)
        launch("/slugify/")
        assertTrue(waitText("Slugify", 15_000))
        assertTrue("paywall must not show", waitGone(paywall, 8_000))
    }

    @Test fun proToolShowsThePaywallWhenLocked() {
        assumeTrue(webViewReady)
        launch("/image-optimize/")
        assertTrue("paywall heading missing", waitText(paywall))
        assertTrue(waitText("Unlock Blade Pro", 15_000))
        assertTrue(waitText("Restore purchase", 15_000))
        assertTrue("the optional-support note must be on the paywall", waitText("completely optional", 15_000))
    }

    @Test fun proToolOpensWhenUnlocked() {
        assumeTrue(webViewReady)
        launch("/robots-txt-tester/", pro = true)
        assertTrue(waitText("robots.txt Tester", 15_000))
        assertTrue("paywall must not show", waitGone(paywall, 8_000))
    }

    @Test fun germanDeepLinksRenderInGerman() {
        assumeTrue(webViewReady)
        launch("/de/image-optimize/")
        assertTrue("German paywall missing", waitText("Dieses Werkzeug gehört zu Blade Pro"))
        assertTrue(waitText("völlig freiwillig", 15_000))
    }

    @Test fun unknownTranslatedPathStillShowsTheApp() {
        assumeTrue(webViewReady)
        launch("/ja/no-such-tool-xyz/")
        assertTrue(waitText("Blade", 15_000))
    }

    /** Calls a native-only tool through the bridge and returns "OK <text>" or "ERR <message>". */
    private fun nativeTool(id: String, input: String, opts: String): String {
        js("window.__nt = null; BladeNative.runNative('$id', '$input', $opts).then(function (v) { window.__nt = 'OK ' + v; }, function (e) { window.__nt = 'ERR ' + e.message; }); 0")
        assertTrue("native tool never answered", waitFor(30_000, "native answer") { js("window.__nt").let { it != null && it != "null" } })
        return js("window.__nt")!!.trim('"')
    }

    /** Native-only tools have a page in the app, and the bridge refuses them without Pro. */
    @Test fun nativeToolPageExistsAndTheBridgeRefusesWithoutPro() {
        assumeTrue(webViewReady)
        launch("/native-wake-on-lan/")
        assertTrue("locked native tool must show the paywall", waitText("This tool is part of Blade Pro", 20_000))
        val answer = nativeTool("native-wake-on-lan", "00:11:22:33:44:55", "{broadcast:''}")
        assertTrue(answer, answer.startsWith("ERR") && answer.contains("Blade Pro is required"))
    }

    /** With Pro the native shell really sends the packet and the safety rules are enforced by the shell. */
    @Test fun nativeToolRunsWithProAndTheShellEnforcesItsRules() {
        assumeTrue(webViewReady)
        launch("/native-wake-on-lan/", pro = true)
        assertTrue(waitText("Wake on LAN", 20_000))
        val ok = nativeTool("native-wake-on-lan", "00:11:22:33:44:55", "{broadcast:''}")
        assertTrue(ok, ok.startsWith("OK") && ok.contains("Magic packet for 00:11:22:33:44:55"))
        Thread.sleep(1_200)  // the shell rate limits a tool to one run a second
        val badMac = nativeTool("native-wake-on-lan", "nonsense", "{broadcast:''}")
        assertTrue(badMac, badMac.startsWith("ERR") && badMac.contains("MAC address"))
        Thread.sleep(1_200)
        val outside = nativeTool("native-wake-on-lan", "00:11:22:33:44:55", "{broadcast:'8.8.8.255'}")
        assertTrue(outside, outside.startsWith("ERR") && outside.contains("your own network"))
        val unknown = nativeTool("native-nope", "x", "{}")
        assertTrue(unknown, unknown.startsWith("ERR"))
    }

    /** A WebAssembly tool runs inside the Android WebView: the Go formatter compiles its module and formats the example. */
    @Test fun webAssemblyToolRuns() {
        assumeTrue(webViewReady)
        launch("/go-format/", pro = true)
        assertTrue(waitText("Try an example", 15_000))
        assertTrue("wasm formatter produced no output: ${exampleOutput().take(200)}", runExample("x := 1"))
    }

    /** Download buttons make a blob link; the shell hands it to the system save dialog and writes the bytes there. */
    @Test fun downloadGoesThroughTheSystemSaveDialog() {
        assumeTrue(webViewReady)
        launch("/go-format/", pro = true)
        assertTrue(waitText("Try an example", 15_000))
        assertTrue("wasm formatter produced no output", runExample("x := 1"))
        assertTrue("no Download button", waitText("Download", 20_000))
        clickButton("Download")
        val save = device.wait(Until.findObject(By.res("com.android.documentsui", "menu_save")), 30_000)
            ?: device.wait(Until.findObject(By.text("Save")), 5_000) ?: device.wait(Until.findObject(By.text("SAVE")), 5_000)
        assertNotNull("the system save dialog never opened", save)
        val target = "${save.resourceName} / ${save.text}"
        save.click()
        // executeShellCommand does not use a shell: no quoting, globbing or redirects, so list the folder and filter here.
        var saved = ""
        val found = waitFor(30_000, "saved file") {
            saved = device.executeShellCommand("ls /sdcard/Download").lines().map { it.trim() }.firstOrNull { it.startsWith("blade") }.orEmpty()
            saved.isNotEmpty()
        }
        assertTrue("the saved file never appeared in Downloads (clicked $target)", found)
        // Scoped storage hides the file's content from the shell and from path reads, but the listing shows the size: the formatted
        // example is 45 bytes ("45 characters" in the page), where an empty or failed write would be 0.
        var size = -1L
        waitFor(20_000, "the 45 formatted bytes") {
            size = device.executeShellCommand("ls -l /sdcard/Download/$saved").trim().split(Regex("\\s+")).getOrNull(4)?.toLongOrNull() ?: -1
            size == 45L
        }
        assertTrue("the saved file '$saved' is $size bytes, expected the 45 formatted bytes", size == 45L)
    }

    private fun restoreWith(key: String) {
        assertTrue(waitText("Restore purchase", 15_000))
        clickButton("Restore purchase")
        val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 20_000)
        assertNotNull("the key dialog never opened", field)
        field.text = key
        // A tap on a slow image can be lost: click until the dialog has closed.
        var closed = false
        for (attempt in 1..4) {
            device.wait(Until.findObject(By.text("Unlock")), 10_000)?.click()
            closed = device.wait(Until.gone(By.text("Enter your licence key")), 6_000) == true  // not EditText: an unlocked tool page has its own text area
            if (closed) break
        }
        assertTrue("the key dialog never closed", closed)
    }

    @Test fun pastingAValidKeyUnlocksPro() {
        assumeTrue(webViewReady)
        launch("/robots-txt-tester/")
        restoreWith(TestKeys.key())
        assertTrue("still locked after a valid key", waitGone(paywall, 30_000))
    }

    @Test fun anInvalidKeyIsRefusedAndStaysLocked() {
        assumeTrue(webViewReady)
        launch("/image-optimize/")
        restoreWith("BLD1.e30.AAAA")
        assertTrue("the refusal message never appeared in the page", waitText("There is no earlier purchase to restore", 30_000))
        assertTrue(waitText(paywall))
    }

    @Test fun aToolLinkOpensThatToolsPage() {
        assumeTrue(webViewReady)
        launch(data = Uri.parse("blade://tool/native-remove-bg"), fresh = true)
        assertTrue("the tool page never showed", waitText("Remove Image Backgrounds", 45_000))
        assertTrue(js("location.pathname")?.contains("/native-remove-bg/") == true)
        // A link that is not a plain tool id changes nothing: the page stays where it was.
        launch(data = Uri.parse("blade://tool/..%2Flicense"), fresh = false)
        assertTrue(js("location.pathname")?.contains("/native-remove-bg/") == true)
    }

    @Test fun theLicenceLinkUnlocksPro() {
        assumeTrue(webViewReady)
        launch(data = Uri.parse("blade://license?key=${TestKeys.key()}"), fresh = false)
        assertTrue("the app never showed after the link", waitText("Search tools", 30_000))
        // The key is stored: a later launch (not a fresh install) opens the Pro tool with no paywall.
        launch("/robots-txt-tester/", fresh = false)
        assertTrue(waitText("robots.txt Tester", 15_000))
        assertTrue("paywall must not show", waitGone(paywall, 8_000))
    }
}

/** Mints keys with the debug build's trusted test key (the same fixed seed as core's test fixtures). */
object TestKeys {
    private val seed = ByteArray(32) { (it * 7 + 3).toByte() }
    private val enc = Base64.getUrlEncoder().withoutPadding()

    fun key(id: String = "lic_uitest", features: String = "\"pro_launch\""): String {
        val claims = enc.encodeToString("""{"v":1,"id":"$id","p":"blade-direct","f":[$features],"a":"acct_uitest","iat":1800000000,"exp":0,"h":"t***@e***.com"}""".toByteArray())
        val signer = Ed25519Signer().also { it.init(true, Ed25519PrivateKeyParameters(seed, 0)) }
        val message = "BLD1.$claims".toByteArray(Charsets.US_ASCII)
        signer.update(message, 0, message.size)
        return "BLD1.$claims.${enc.encodeToString(signer.generateSignature())}"
    }
}
