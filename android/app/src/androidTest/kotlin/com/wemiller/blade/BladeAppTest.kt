package com.wemiller.blade

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import androidx.webkit.WebViewFeature
import java.util.Base64
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.junit.Assert.assertFalse
import org.junit.Assert.assertEquals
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
 * The screens are native Compose; every control carries a test tag that UiAutomator sees as its resource id (testTagsAsResourceId).
 * Nothing here reads a web page: the engine's hidden web view has no accessible content.
 */
@RunWith(AndroidJUnit4::class)
class BladeAppTest {
    private val device: UiDevice = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val pkg = "com.wemiller.blade.direct"
    private val lockTag = "pro-lock"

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

    /** Pictures of the plans screen for people to look at (kept by the CI run and by the NAS script's output). */
    private fun shot(name: String) { device.takeScreenshot(java.io.File("/sdcard/Download/shot-$name.png")) }

    // No force-stop and no pressHome between tests: instrumentation runs inside the app's process (stopping it kills the run), and hiding the
    // window made the emulator's software GPU stall the app's render thread (ANR in HardwareRenderer.setStopped).

    private fun launch(tool: String? = null, pro: Boolean = false, data: Uri? = null, fresh: Boolean = true, plans: String? = null) {
        val intent = (if (data != null) Intent(Intent.ACTION_VIEW, data) else context.packageManager.getLaunchIntentForPackage(pkg)!!)
            .setPackage(pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)  // no CLEAR_TASK: the live singleTask activity gets onNewIntent and resets itself
        if (tool != null) intent.putExtra("start_tool", tool)
        if (plans != null) intent.putExtra("test_plans", plans)
        if (pro) intent.putExtra("pro_unlocked", true) else if (fresh) intent.putExtra("fresh_install", true)
        // A cold start right after the previous test's teardown occasionally loses the launch on slower images: ask once more.
        var shown = false
        for (attempt in 1..2) {
            context.startActivity(intent)
            shown = device.wait(Until.hasObject(By.pkg(pkg).depth(0)), 45_000)
            if (shown) break
        }
        assertTrue("app did not come to the front", shown)
    }

    private fun tag(id: String): UiObject2? = device.wait(Until.findObject(By.res(id)), 30_000)
    private fun gone(id: String, ms: Long = 20_000) = device.wait(Until.gone(By.res(id)), ms) == true
    /**
     * Finds something on the plans screen, which scrolls when it doesn't fit: looks where the screen is, then ten slow swipes further down,
     * then back up. Plain swipes, because UiObject2.scroll reports "no more" too early on a Compose list and would turn around halfway.
     */
    private fun reach(by: BySelector, ms: Long = 90_000): UiObject2? {
        val end = System.currentTimeMillis() + ms
        val x = device.displayWidth / 2; val low = device.displayHeight * 7 / 10; val high = device.displayHeight * 4 / 10
        var swipes = 0
        while (true) {
            device.wait(Until.findObject(by), 1_000)?.let { return it }
            if (System.currentTimeMillis() > end) return null
            if (swipes++ % 20 < 10) device.swipe(x, low, x, high, 40) else device.swipe(x, high, x, low, 40)
        }
    }
    private fun reach(id: String) = reach(By.res(id))
    private fun present(id: String) = device.hasObject(By.res(id))
    private fun text(id: String): String = tag(id)?.text.orEmpty()

    private fun waitFor(timeout: Long = 60_000, what: String = "condition", check: () -> Boolean): Boolean {
        val end = System.currentTimeMillis() + timeout
        while (System.currentTimeMillis() < end) { if (check()) return true; Thread.sleep(700) }
        android.util.Log.w("BladeQA", "timed out waiting for $what")
        return false
    }

    /** Types into a field. A tap on a slow image can be lost, so click first and set the text. */
    private fun type(id: String, value: String) {
        val field = tag(id)
        assertNotNull("$id never showed", field)
        field!!.click()
        field.text = value
    }

    @Test fun oldWebViewFailsClosed() {
        assumeFalse(webViewReady)
        launch("image-optimize")
        assertNotNull("must show the update message", device.wait(Until.findObject(By.textContains("WebView")), 30_000))
        assertTrue(device.findObject(By.textContains("Unlock Blade Pro")) == null)
    }

    @Test fun homeListsTheCategoriesAndTools() {
        assumeTrue(webViewReady)
        launch()
        assertNotNull("home never rendered", tag("category-text"))
        assertNotNull("the Pro row is missing", tag("open-plans"))
        assertNotNull("browse all is missing", tag("browse-all"))
    }

    @Test fun categoryListsItsTools() {
        assumeTrue(webViewReady)
        launch()
        tag("category-encode")!!.click()
        assertNotNull("the category list never showed", tag("tool-a1z26-cipher"))
    }

    @Test fun searchFindsATool() {
        assumeTrue(webViewReady)
        launch()
        type("search-field", "slugify")
        assertNotNull("search found nothing", tag("tool-slugify"))
    }

    @Test fun freeToolRunsAsYouType() {
        assumeTrue(webViewReady)
        launch("slugify")
        type("tool-input", "Hello Blade World")
        assertTrue("the result never appeared", waitFor(30_000, "slug") { text("tool-output").contains("hello-blade-world") })
        assertTrue("the lock must not show", !present(lockTag))
    }

    // Unlocked cases use a light Pro tool (robots.txt Tester): the Image Optimizer's own page is heavy enough that the emulator's software renderer
    // can stall the main thread, which says nothing about Blade. The lock card (any Pro tool, locked) is light.
    @Test fun proToolShowsTheLockWhenLocked() {
        assumeTrue(webViewReady)
        launch("image-optimize")
        assertNotNull("the lock card is missing", tag(lockTag))
        tag("unlock-pro")!!.click()
        assertNotNull("the plans screen never opened", tag("paywall-close"))
        assertNotNull("the support note is missing", reach(By.textContains("hobby project")))
        shot("plans-note")
        tag("paywall-close")!!.click()
        assertTrue("the plans screen never closed", gone("paywall-close"))
        assertNotNull("the tool must still be there, still locked", tag(lockTag))
    }

    /** Amounts made up for the test: the app must show whatever the service answers. */
    private val madeUpPlans = """{"plans":[
        {"plan":"pro-monthly","free_trial_days":null,"price_cents":123,"currency":"usd"},
        {"plan":"pro-yearly","free_trial_days":7,"price_cents":4567,"currency":"usd"},
        {"plan":"pro-lifetime","free_trial_days":null,"price_cents":8901,"currency":"usd"},
        {"plan":"gift","price_cents":null,"currency":null}]}"""

    @Test fun thePlansShowTheServicesPricesAndWhatProAdds() {
        assumeTrue(webViewReady)
        launch("image-optimize", plans = madeUpPlans)
        tag("unlock-pro")!!.click()
        assertNotNull("what Pro adds is missing", reach(By.textContains("What Blade Pro adds")))
        shot("plans-top")
        for (price in listOf("$1.23 per month", "7-day free trial, then $45.67 per year", "$89.01 once")) assertNotNull("$price is missing", reach(By.textContains(price)))
        assertNotNull("Buy is missing", reach("buy-pro"))
        reach("plan-pro-monthly")!!.click()
        assertTrue("picking a plan must select it", waitFor(10_000, "selection") { device.findObject(By.res("plan-pro-monthly"))?.let { it.isChecked || it.isSelected } == true })
        assertNotNull("the key button is missing", reach("have-key"))
        shot("plans-picked")
    }

    /** The emulators have no network (and an empty list stands in for a broken answer): a plain message, the buy page and a retry. */
    @Test fun withoutAnAnswerThePlansScreenSaysSoAndOffersTheBuyPage() {
        assumeTrue(webViewReady)
        launch("image-optimize", plans = "{}")
        tag("unlock-pro")!!.click()
        assertNotNull("the message is missing", reach("plans-failed"))
        assertNotNull("the buy page button is missing", reach("plans-open-page"))
        assertNotNull("the retry button is missing", reach("plans-retry"))
        assertNotNull("the key button is missing", reach("have-key"))
        shot("plans-offline")
    }

    /** The largest text Android offers, on the test's small screen: everything can still be reached. */
    @Test fun thePlansCanBeReachedWithVeryLargeText() {
        assumeTrue(webViewReady)
        fun fontScale(v: String) { device.executeShellCommand("settings put system font_scale $v") }
        fontScale("2.0")
        try {
            launch("image-optimize", plans = madeUpPlans)
            reach("unlock-pro")!!.click()
            for (id in listOf("plan-pro-monthly", "plan-pro-yearly", "plan-pro-lifetime", "buy-pro", "have-key", "support-note")) assertNotNull("$id cannot be reached", reach(id))
            shot("plans-large-text")
            assertNotNull("Close must stay in reach", tag("paywall-close"))
        } finally { fontScale("1.0") }
    }

    /** A free page tool still runs on pasted source, now with the Run button, and an address needs Pro. */
    @Test fun aPageToolRunsOnPastedSourceAndSaysThatFetchingNeedsPro() {
        assumeTrue(webViewReady)
        launch("html-to-text")
        type("tool-input", "<p>Hello page</p>")
        tag("run")!!.click()
        assertTrue("no result from pasted source", waitFor(30_000, "text") { text("tool-output").contains("Hello page") })
        type("tool-input", "example.com")
        tag("run")!!.click()
        assertTrue("the refusal is missing", waitFor(30_000, "refusal") { text("tool-error").contains("Blade Pro") })
    }

    @Test fun theOwnNetworkIsNotFetchedEvenWithPro() {
        assumeTrue(webViewReady)
        launch("html-to-text", pro = true)
        type("tool-input", "https://192.168.1.1/")
        tag("run")!!.click()
        assertTrue("a private address must be refused", waitFor(30_000, "refusal") { text("tool-error").contains("public internet") })
    }

    @Test fun proToolOpensWhenUnlocked() {
        assumeTrue(webViewReady)
        launch("robots-txt-tester", pro = true)
        assertNotNull("the tool never opened", tag("tool-input"))
        assertTrue("the lock must not show", gone(lockTag, 8_000))
    }

    /** A WebAssembly tool runs inside the hidden engine: the Go formatter compiles its module and formats the input. */
    @Test fun webAssemblyToolRuns() {
        assumeTrue(webViewReady)
        launch("go-format", pro = true)
        type("tool-input", "package main\nfunc main() {\nx:=1\n_ = x\n}")
        assertTrue("wasm formatter produced no output", waitFor(60_000, "formatted") { text("tool-output").contains("x := 1") })
    }

    /** Native-only tools run through the shell: a locked one is refused, and with Pro the shell really sends the packet and enforces its rules. */
    @Test fun nativeToolIsLockedWithoutPro() {
        assumeTrue(webViewReady)
        launch("native-wake-on-lan")
        assertNotNull("locked native tool must show the lock card", tag(lockTag))
    }

    @Test fun nativeToolRunsWithProAndTheShellEnforcesItsRules() {
        assumeTrue(webViewReady)
        launch("native-wake-on-lan", pro = true)
        type("tool-input", "00:11:22:33:44:55")
        tag("run")!!.click()
        assertTrue("no packet report", waitFor(30_000, "magic packet") { text("tool-output").contains("Magic packet for 00:11:22:33:44:55") })
        type("tool-input", "nonsense")
        Thread.sleep(1_200)  // one run a second is the tool's own rule
        tag("run")!!.click()
        assertTrue("a bad MAC must be refused", waitFor(30_000, "MAC error") { text("tool-error").contains("MAC address") })
    }

    private fun enterKey(key: String) {
        tag("unlock-pro")?.click() ?: tag("open-plans")!!.click()
        reach("have-key")!!.click()
        val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 20_000)
        assertNotNull("the key dialog never opened", field)
        field.text = key
        // A tap on a slow image can be lost: click until the dialog has closed.
        var closed = false
        for (attempt in 1..4) {
            device.wait(Until.findObject(By.text("Unlock")), 10_000)?.click()
            closed = device.wait(Until.gone(By.text("Enter your licence key")), 6_000) == true
            if (closed) break
        }
        assertTrue("the key dialog never closed", closed)
    }

    @Test fun pastingAValidKeyUnlocksPro() {
        assumeTrue(webViewReady)
        launch("robots-txt-tester")
        enterKey(TestKeys.key())
        assertTrue("still locked after a valid key", gone(lockTag, 30_000))
    }

    @Test fun anInvalidKeyIsRefusedAndStaysLocked() {
        assumeTrue(webViewReady)
        launch("image-optimize")
        enterKey("BLD1.e30.AAAA")
        // A refused key leaves the plans screen open; closing it shows the tool still locked.
        tag("paywall-close")!!.click()
        assertNotNull("the tool must stay locked", tag(lockTag))
    }

    @Test fun aToolLinkOpensThatTool() {
        assumeTrue(webViewReady)
        launch(data = Uri.parse("blade://tool/native-remove-bg"), fresh = true)
        assertNotNull("the tool page never showed", tag("run"))
        // A link that is not a plain tool id changes nothing: the tool stays where it was.
        launch(data = Uri.parse("blade://tool/..%2Flicense"), fresh = false)
        assertNotNull("the tool must still be showing", tag("run"))
    }

    @Test fun theLicenceLinkUnlocksPro() {
        assumeTrue(webViewReady)
        LicenceStore(context).key = null  // a key left by an earlier test would make the app ask before replacing it
        launch(data = Uri.parse("blade://license?key=${TestKeys.key()}"), fresh = false)
        assertNotNull("the app never showed after the link", tag("open-plans"))
        // The key is stored: a later launch (not a fresh install) opens the Pro tool with no lock.
        launch("robots-txt-tester", fresh = false)
        assertNotNull("the tool never opened", tag("tool-input"))
        assertTrue("the lock must not show", gone(lockTag, 8_000))
    }

    @Test fun aLinkAsksBeforeReplacingAWorkingKey() {
        assumeTrue(webViewReady)
        val store = LicenceStore(context)
        val mine = TestKeys.key(id = "lic_mine")
        val other = TestKeys.key(id = "lic_other")
        store.key = mine
        launch(data = Uri.parse("blade://license?key=$other"), fresh = false)
        val keep = device.wait(Until.findObject(By.text("Keep current key")), 30_000)
        assertNotNull("the app must ask first", keep)
        assertEquals(mine, store.key)
        keep!!.click()
        assertTrue(device.wait(Until.gone(By.text("Keep current key")), 10_000) == true)
        assertEquals(mine, store.key)
        launch(data = Uri.parse("blade://license?key=$other"), fresh = false)
        device.wait(Until.findObject(By.text("Replace")), 30_000)!!.click()
        assertTrue("the new key was not stored", waitFor(20_000, "the new key") { store.key == other })
        store.key = null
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
