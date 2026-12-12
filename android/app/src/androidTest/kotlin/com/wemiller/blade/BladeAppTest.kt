package com.wemiller.blade

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import java.util.Base64
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.junit.After
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Runs the real app (the `direct` debug build) on an emulator in the QA environment, never on the host Mac.
 * The same cases as the Apple UI tests, plus the licence-key paths that Android has instead of a store: pasting a
 * key (Restore) and the `blade://license` link. The page's text comes through the accessibility tree.
 */
@RunWith(AndroidJUnit4::class)
class BladeAppTest {
    private val device: UiDevice = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val pkg = "com.wemiller.blade.direct"

    private fun launch(path: String? = null, pro: Boolean = false, data: Uri? = null, fresh: Boolean = true) {
        device.pressHome()
        val intent = (if (data != null) Intent(Intent.ACTION_VIEW, data) else context.packageManager.getLaunchIntentForPackage(pkg)!!)
            .setPackage(pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        if (path != null) intent.putExtra("start_path", path)
        if (pro) intent.putExtra("pro_unlocked", true) else if (fresh) intent.putExtra("fresh_install", true)
        // A cold start right after the previous test's teardown occasionally loses the launch on slower images: ask once more.
        var shown = false
        for (attempt in 1..2) {
            context.startActivity(intent)
            shown = device.wait(Until.hasObject(By.pkg(pkg).depth(0)), 45_000)
            if (shown) break
            device.pressHome()
        }
        assertTrue("app did not come to the front", shown)
    }

    /** Finds page text through the accessibility tree. WebView refreshes that tree lazily, so a miss nudges the page and asks again. */
    private fun page(text: String, timeout: Long = 60_000): UiObject2? {
        val end = System.currentTimeMillis() + timeout
        while (true) {
            val slice = minOf(6_000L, maxOf(end - System.currentTimeMillis(), 1_000L))
            (device.wait(Until.findObject(By.textContains(text)), slice) ?: device.findObject(By.descContains(text)))?.let { return it }
            if (System.currentTimeMillis() >= end) {
                // Evidence taken at the moment of the miss, before the test's cleanup moves the app.
                val tag = text.filter { it.isLetterOrDigit() }.take(24)
                device.takeScreenshot(java.io.File("/sdcard/Download/fail-miss-$tag.png"))
                device.dumpWindowHierarchy(java.io.File("/sdcard/Download/fail-miss-$tag.xml"))
                return null
            }
            val w = device.displayWidth; val h = device.displayHeight
            device.swipe(w / 2, h / 2, w / 2, h / 2 + 40, 5)
        }
    }

    /** The site needs web message listeners and document-start scripts; an older WebView must show the update message instead. */
    private val webViewReady = androidx.webkit.WebViewFeature.isFeatureSupported(androidx.webkit.WebViewFeature.WEB_MESSAGE_LISTENER) &&
        androidx.webkit.WebViewFeature.isFeatureSupported(androidx.webkit.WebViewFeature.DOCUMENT_START_SCRIPT)

    @get:org.junit.Rule val timeout: org.junit.rules.Timeout = org.junit.rules.Timeout.seconds(180)
    @get:org.junit.Rule val onFail = object : org.junit.rules.TestWatcher() {
        override fun failed(e: Throwable?, d: org.junit.runner.Description) {
            device.takeScreenshot(java.io.File("/sdcard/Download/fail-${d.methodName}.png"))
            device.dumpWindowHierarchy(java.io.File("/sdcard/Download/fail-${d.methodName}.xml"))
        }
    }

    // No force-stop here: instrumentation runs inside the app's own process, so stopping the package would kill the test run.
    @After fun leave() { device.pressHome() }

    @Test fun oldWebViewFailsClosed() {
        org.junit.Assume.assumeFalse(webViewReady)
        launch("/image-optimize/")
        assertNotNull("must show the update message", page("WebView", 20_000))
        assertNull(device.findObject(By.textContains("Unlock Blade Pro")))
    }

    @Test fun homeLoadsFromTheBundle() {
        org.junit.Assume.assumeTrue(webViewReady)
        launch()
        assertNotNull("home page text never appeared", page("Blade"))
    }

    @Test fun freeToolOpensDirectly() {
        org.junit.Assume.assumeTrue(webViewReady)
        launch("/slugify/")
        assertNotNull(page("Slugify"))
        assertNull(device.findObject(By.textContains("This tool is part of Blade Pro")))
    }

    @Test fun proToolShowsThePaywallWhenLocked() {
        org.junit.Assume.assumeTrue(webViewReady)
        launch("/image-optimize/")
        assertNotNull("paywall heading missing", page("This tool is part of Blade Pro"))
        assertNotNull(page("Unlock Blade Pro", 5_000))
        assertNotNull(page("Restore purchase", 5_000))
        assertNotNull("the optional-support note must be on the paywall", page("completely optional", 5_000))
    }

    @Test fun proToolOpensWhenUnlocked() {
        org.junit.Assume.assumeTrue(webViewReady)
        launch("/image-optimize/", pro = true)
        assertNotNull(page("Optimize"))
        assertNull(device.wait(Until.findObject(By.textContains("This tool is part of Blade Pro")), 8_000))
    }

    @Test fun germanDeepLinksRenderInGerman() {
        org.junit.Assume.assumeTrue(webViewReady)
        launch("/de/image-optimize/")
        assertNotNull("German paywall missing", page("Dieses Werkzeug gehört zu Blade Pro"))
        assertNotNull(page("völlig freiwillig", 5_000))
    }

    @Test fun unknownTranslatedPathStillShowsTheApp() {
        org.junit.Assume.assumeTrue(webViewReady)
        launch("/ja/no-such-tool-xyz/")
        assertNotNull(page("Blade"))
    }

    @Test fun pastingAValidKeyUnlocksPro() {
        org.junit.Assume.assumeTrue(webViewReady)
        launch("/image-optimize/")
        page("Restore purchase")!!.click()
        val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 20_000)
        assertNotNull("the key dialog never opened", field)
        field.text = TestKeys.key()
        device.wait(Until.findObject(By.text("Unlock")), 10_000)!!.click()
        assertNull("still locked after a valid key", device.wait(Until.findObject(By.textContains("This tool is part of Blade Pro")), 15_000))
    }

    @Test fun anInvalidKeyIsRefusedAndStaysLocked() {
        org.junit.Assume.assumeTrue(webViewReady)
        launch("/image-optimize/")
        page("Restore purchase")!!.click()
        val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 20_000)
        field.text = "BLD1.e30.AAAA"
        device.wait(Until.findObject(By.text("Unlock")), 10_000)!!.click()
        // The refusal message is on screen but WebView does not expose that status line to accessibility, so assert the outcome.
        assertNotNull("paywall must still be there", page("Unlock Blade Pro", 20_000))
    }

    @Test fun theLicenceLinkUnlocksPro() {
        org.junit.Assume.assumeTrue(webViewReady)
        launch(data = Uri.parse("blade://license?key=${TestKeys.key()}"), fresh = false)
        assertNotNull("the app never showed after the link", page("Blade", 30_000))
        // The key is stored: a later launch (not a fresh install) opens the Pro tool with no paywall.
        launch("/image-optimize/", fresh = false)
        assertNotNull(page("Optimize", 60_000))
        assertNull(device.wait(Until.findObject(By.textContains("This tool is part of Blade Pro")), 5_000))
    }
}

/** Mints keys with the debug build's trusted test key (the same fixed seed as core's test fixtures). */
object TestKeys {
    private val seed = ByteArray(32) { (it * 7 + 3).toByte() }
    private val enc = Base64.getUrlEncoder().withoutPadding()

    fun key(id: String = "txn_uitest", features: String = "\"pro_launch\""): String {
        val claims = enc.encodeToString("""{"v":1,"id":"$id","p":"blade","f":[$features],"iat":1800000000,"h":"t***@e***.com"}""".toByteArray())
        val signer = Ed25519Signer().also { it.init(true, Ed25519PrivateKeyParameters(seed, 0)) }
        val message = "BLD1.$claims".toByteArray(Charsets.US_ASCII)
        signer.update(message, 0, message.size)
        return "BLD1.$claims.${enc.encodeToString(signer.generateSignature())}"
    }
}
