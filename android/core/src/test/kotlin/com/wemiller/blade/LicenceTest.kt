package com.wemiller.blade

import com.wemiller.blade.bridge.Entitlements
import com.wemiller.blade.licence.LicenceStatus
import com.wemiller.blade.licence.LicenceVerifier
import com.wemiller.blade.licence.Reason
import com.wemiller.blade.licence.RevocationStore
import com.wemiller.blade.licence.LicenceFormat
import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

private const val NOW = 1_800_000_100L

class LicenceTest {
    private val verifier = LicenceFormat.verifier(listOf(Fixtures.publicKey))

    @Test fun aValidKeyUnlocksWhatItNames() {
        val s = verifier.verify(Fixtures.key(), NOW)
        assertTrue(s.unlocked)
        assertEquals(setOf("pro_launch"), Entitlements.productsFor(s))
        assertEquals("lic_test1", (s as LicenceStatus.Active).claims.id)
    }

    @Test fun aKeyFromAnotherSignerIsRefused() {
        val s = verifier.verify(Fixtures.key(signer = Fixtures.otherSigner()), NOW)
        assertEquals(Reason.SIGNATURE, (s as LicenceStatus.Invalid).reason)
        assertTrue(Entitlements.productsFor(s).isEmpty())
    }

    @Test fun editingTheClaimsBreaksTheSignature() {
        val parts = Fixtures.key().split('.')
        val forged = Fixtures.b64("""{"v":1,"id":"x","p":"blade-direct","f":["all"],"a":"x","iat":1,"exp":0,"h":"x"}""")
        val s = verifier.verify("${parts[0]}.$forged.${parts[2]}", NOW)
        assertEquals(Reason.SIGNATURE, (s as LicenceStatus.Invalid).reason)
    }

    @Test fun otherProductsAndPrefixesAreRefused() {
        assertEquals(Reason.PRODUCT, (verifier.verify(Fixtures.key(product = "shoutfetti"), NOW) as LicenceStatus.Invalid).reason)
        assertEquals(Reason.MALFORMED, (verifier.verify(Fixtures.key(prefix = "SFL1"), NOW) as LicenceStatus.Invalid).reason)
    }

    @Test fun malformedTextIsRefusedNotThrown() {
        for (bad in listOf("", "BLD1", "BLD1.a.b", "BLD1..", "BLD1.e30.AAAA", " ", "BLD1.${"=".repeat(5)}.x.y", Fixtures.key() + "x")) {
            assertFalse(verifier.verify(bad, NOW).unlocked, bad)
        }
    }

    @Test fun onlyADifferentGoodKeyOverAWorkingOneNeedsAConfirmation() {
        val check = { k: String -> verifier.verify(k, NOW) }
        val mine = Fixtures.key(id = "lic_mine")
        val other = Fixtures.key(id = "lic_other")
        assertTrue(Entitlements.replacesWorkingKey(mine, other, check))
        assertFalse(Entitlements.replacesWorkingKey(null, other, check))
        assertFalse(Entitlements.replacesWorkingKey(mine, " $mine\n", check))
        assertFalse(Entitlements.replacesWorkingKey(mine, "BLD1.e30.AAAA", check))
        assertFalse(Entitlements.replacesWorkingKey("BLD1.e30.AAAA", other, check))
    }

    @Test fun surroundingWhitespaceFromPastingIsTolerated() {
        assertTrue(verifier.verify("  ${Fixtures.key()}\n", NOW).unlocked)
    }

    @Test fun paddedBase64IsRejected() {
        val k = Fixtures.key()
        val parts = k.split('.')
        val padded = Base64.getUrlEncoder().encodeToString(Base64.getUrlDecoder().decode(parts[2]))
        if (padded.contains('=')) assertFalse(verifier.verify("${parts[0]}.${parts[1]}.$padded", NOW).unlocked)
    }

    @Test fun revokedIdsAreRefused() {
        val s = verifier.verify(Fixtures.key(id = "lic_refunded"), NOW, revoked = setOf("lic_refunded"))
        assertEquals(Reason.REVOKED, (s as LicenceStatus.Invalid).reason)
    }

    @Test fun aGiftKeyUnlocksEverythingIncludingFutureProducts() {
        val s = verifier.verify(Fixtures.key(features = listOf("all")), NOW)
        assertEquals(setOf("all", "pro_launch"), Entitlements.productsFor(s))
    }

    @Test fun laterPacksAreSeparateAndUnknownFeaturesAreIgnored() {
        val s = verifier.verify(Fixtures.key(features = listOf("pro_launch", "pack_extra", "Evil Feature", "com.apple.x")), NOW)
        assertEquals(setOf("pro_launch", "pack_extra"), Entitlements.productsFor(s))
    }

    @Test fun anExpiredKeyKeepsWorkingThroughTheGraceWeekThenLocks() {
        val k = Fixtures.key(exp = NOW)
        assertTrue(verifier.verify(k, NOW + 6 * 24 * 3600).unlocked)
        assertEquals(Reason.EXPIRED, (verifier.verify(k, NOW + 8 * 24 * 3600) as LicenceStatus.Invalid).reason)
    }

    @Test fun noKeyMeansNoProducts() {
        assertTrue(Entitlements.productsFor(null).isEmpty())
    }

    @Test fun publicKeysParseFromBuildText() {
        val csv = Base64.getUrlEncoder().withoutPadding().encodeToString(Fixtures.publicKey)
        assertEquals(1, LicenceFormat.parsePublicKeys(" $csv , ").size)
        assertTrue(LicenceFormat.parsePublicKeys("").isEmpty())
    }
}

class RevocationTest {
    private val keys = listOf(Fixtures.publicKey)

    @Test fun aNewerSignedListReplacesTheOlderOneButNeverTheReverse() {
        val store = RevocationStore(keys, "BLD1")
        assertTrue(store.accept(Fixtures.revocations(10, listOf("a"))))
        assertTrue(store.accept(Fixtures.revocations(20, listOf("a", "b"))))
        assertFalse(store.accept(Fixtures.revocations(15, emptyList())), "an older list must not un-revoke")
        assertFalse(store.accept(Fixtures.revocations(20, emptyList())))
        assertEquals(setOf("a", "b"), store.list.ids)
    }

    @Test fun unsignedOrForgedListsAreIgnored() {
        val store = RevocationStore(keys, "BLD1")
        assertFalse(store.accept("BLDR1.${Fixtures.b64("""{"iat":5,"ids":["x"]}""")}.${Fixtures.sign("other")}"))
        assertFalse(store.accept("garbage"))
        assertTrue(store.list.ids.isEmpty())
    }

    @Test fun listsFromAnotherKeyAreIgnored() {
        val store = RevocationStore(listOf(Fixtures.otherPublicKey), "BLD1")
        assertFalse(store.accept(Fixtures.revocations(10, listOf("a"))))
    }

    @Test fun aMissingListNeverLocksAnyone() {
        val store = RevocationStore(keys, "BLD1")
        assertNull(LicenceFormat.verifier(keys).verify(Fixtures.key(), NOW, null, store.list.ids).let { (it as? LicenceStatus.Invalid)?.reason })
    }
}

class DebugKeyPinTest {
    /** app/build.gradle.kts pins the public half of the test key for debug builds (and refuses it in a release); it must match the fixtures. */
    @Test fun theDebugBuildPinMatchesTheFixtureKey() {
        val pinned = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(Fixtures.publicKey)
        val gradle = java.io.File("../app/build.gradle.kts").readText()
        assertTrue(gradle.contains("val testLicenceKeys = listOf(\"$pinned\", "), "the list of test keys")
        assertTrue(gradle.contains("""buildConfigField("String", "DEBUG_LICENCE_KEY", "\"${'$'}{testLicenceKeys.joinToString(",")}\"")"""), "debug builds trust exactly that list")
    }
}
