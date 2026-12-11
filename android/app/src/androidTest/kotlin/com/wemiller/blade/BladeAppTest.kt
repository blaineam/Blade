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

    private fun launch(path: String? = null, pro: Boolean = false, data: Uri? = null) {
        device.pressHome()
        val intent = (if (data != null) Intent(Intent.ACTION_VIEW, data) else context.packageManager.getLaunchIntentForPackage(pkg)!!)
            .setPackage(pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        if (path != null) intent.putExtra("start_path", path)
        if (pro) intent.putExtra("pro_unlocked", true) else intent.putExtra("fresh_install", true)
        context.startActivity(intent)
        assertTrue("app did not come to the front", device.wait(Until.hasObject(By.pkg(pkg).depth(0)), 20_000))
    }

    private fun page(text: String, timeout: Long = 60_000): UiObject2? =
        device.wait(Until.findObject(By.textContains(text)), timeout) ?: device.wait(Until.findObject(By.descContains(text)), 2_000)

    @After fun stop() { device.executeShellCommand("am force-stop $pkg") }

    @Test fun homeLoadsFromTheBundle() {
        launch()
        assertNotNull("home page text never appeared", page("Blade"))
    }

    @Test fun freeToolOpensDirectly() {
        launch("/slugify/")
        assertNotNull(page("Slugify"))
        assertNull(device.findObject(By.textContains("This tool is part of Blade Pro")))
    }

    @Test fun proToolShowsThePaywallWhenLocked() {
        launch("/image-optimize/")
        assertNotNull("paywall heading missing", page("This tool is part of Blade Pro"))
        assertNotNull(page("Unlock Blade Pro", 5_000))
        assertNotNull(page("Restore purchase", 5_000))
        assertNotNull("the optional-support note must be on the paywall", page("completely optional", 5_000))
    }

    @Test fun proToolOpensWhenUnlocked() {
        launch("/image-optimize/", pro = true)
        assertNotNull(page("Optimize"))
        assertNull(device.wait(Until.findObject(By.textContains("This tool is part of Blade Pro")), 8_000))
    }

    @Test fun germanDeepLinksRenderInGerman() {
        launch("/de/image-optimize/")
        assertNotNull("German paywall missing", page("Dieses Werkzeug gehört zu Blade Pro"))
        assertNotNull(page("völlig freiwillig", 5_000))
    }

    @Test fun unknownTranslatedPathStillShowsTheApp() {
        launch("/ja/no-such-tool-xyz/")
        assertNotNull(page("Blade"))
    }

    @Test fun pastingAValidKeyUnlocksPro() {
        launch("/image-optimize/")
        page("Restore purchase")!!.click()
        val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 20_000)
        assertNotNull("the key dialog never opened", field)
        field.text = TestKeys.key()
        device.wait(Until.findObject(By.text("Unlock")), 10_000)!!.click()
        assertNull("still locked after a valid key", device.wait(Until.findObject(By.textContains("This tool is part of Blade Pro")), 15_000))
    }

    @Test fun anInvalidKeyIsRefusedAndStaysLocked() {
        launch("/image-optimize/")
        page("Restore purchase")!!.click()
        val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 20_000)
        field.text = "BLD1.e30.AAAA"
        device.wait(Until.findObject(By.text("Unlock")), 10_000)!!.click()
        assertNotNull(page("There is no earlier purchase to restore", 20_000))
    }

    @Test fun theLicenceLinkUnlocksPro() {
        launch("/image-optimize/", data = Uri.parse("blade://license?key=${TestKeys.key()}"))
        assertNotNull("no toast or tool after the link", page("Blade Pro is unlocked", 15_000) ?: page("Optimize", 30_000))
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
