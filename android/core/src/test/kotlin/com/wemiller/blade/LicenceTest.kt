package com.wemiller.blade

import com.wemiller.blade.bridge.Entitlements
import com.wemiller.blade.licence.LicenceStatus
import com.wemiller.blade.licence.LicenceVerifier
import com.wemiller.blade.licence.Reason
import com.wemiller.blade.licence.RevocationStore
import com.wemiller.blade.licence.parsePublicKeys
import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class LicenceTest {
    private val verifier = LicenceVerifier(listOf(Fixtures.publicKey))

    @Test fun aValidKeyUnlocksWhatItNames() {
        val s = verifier.verify(Fixtures.key())
        assertTrue(s.unlocked)
        assertEquals(setOf("pro_launch"), Entitlements.productsFor(s))
        assertEquals("txn_test1", (s as LicenceStatus.Active).claims.id)
    }

    @Test fun aKeyFromAnotherSignerIsRefused() {
        val s = verifier.verify(Fixtures.key(signer = Fixtures.otherSigner()))
        assertEquals(Reason.SIGNATURE, (s as LicenceStatus.Invalid).reason)
        assertTrue(Entitlements.productsFor(s).isEmpty())
    }

    @Test fun editingTheClaimsBreaksTheSignature() {
        val parts = Fixtures.key().split('.')
        val forged = Fixtures.b64("""{"v":1,"id":"x","p":"blade","f":["all"],"iat":1,"h":"x"}""")
        val s = verifier.verify("${parts[0]}.$forged.${parts[2]}")
        assertEquals(Reason.SIGNATURE, (s as LicenceStatus.Invalid).reason)
    }

    @Test fun otherProductsAndPrefixesAreRefused() {
        assertEquals(Reason.PRODUCT, (verifier.verify(Fixtures.key(product = "shoutfetti")) as LicenceStatus.Invalid).reason)
        assertEquals(Reason.MALFORMED, (verifier.verify(Fixtures.key(prefix = "SFL1")) as LicenceStatus.Invalid).reason)
    }

    @Test fun malformedTextIsRefusedNotThrown() {
        for (bad in listOf("", "BLD1", "BLD1.a.b", "BLD1..", "BLD1.e30.AAAA", " ", "BLD1.${"=".repeat(5)}.x.y", Fixtures.key() + "x")) {
            assertFalse(verifier.verify(bad).unlocked, bad)
        }
    }

    @Test fun surroundingWhitespaceFromPastingIsTolerated() {
        assertTrue(verifier.verify("  ${Fixtures.key()}\n").unlocked)
    }

    @Test fun paddedBase64IsRejected() {
        val k = Fixtures.key()
        val parts = k.split('.')
        val padded = Base64.getUrlEncoder().encodeToString(Base64.getUrlDecoder().decode(parts[2]))
        if (padded.contains('=')) assertFalse(verifier.verify("${parts[0]}.${parts[1]}.$padded").unlocked)
    }

    @Test fun revokedIdsAreRefused() {
        val s = verifier.verify(Fixtures.key(id = "txn_refunded"), revoked = setOf("txn_refunded"))
        assertEquals(Reason.REVOKED, (s as LicenceStatus.Invalid).reason)
    }

    @Test fun aGiftKeyUnlocksEverythingIncludingFutureProducts() {
        val s = verifier.verify(Fixtures.key(features = listOf("all")))
        assertEquals(setOf("all", "pro_launch"), Entitlements.productsFor(s))
    }

    @Test fun laterPacksAreSeparateAndUnknownFeaturesAreIgnored() {
        val s = verifier.verify(Fixtures.key(features = listOf("pro_launch", "pack_extra", "Evil Feature", "com.apple.x")))
        assertEquals(setOf("pro_launch", "pack_extra"), Entitlements.productsFor(s))
    }

    @Test fun noKeyMeansNoProducts() {
        assertTrue(Entitlements.productsFor(null).isEmpty())
    }

    @Test fun publicKeysParseFromBuildText() {
        val csv = Base64.getUrlEncoder().withoutPadding().encodeToString(Fixtures.publicKey)
        assertEquals(1, parsePublicKeys(" $csv , ").size)
        assertTrue(parsePublicKeys("").isEmpty())
    }
}

class RevocationTest {
    private val keys = listOf(Fixtures.publicKey)

    @Test fun aNewerSignedListReplacesTheOlderOneButNeverTheReverse() {
        val store = RevocationStore(keys)
        assertTrue(store.accept(Fixtures.revocations(10, listOf("a"))))
        assertTrue(store.accept(Fixtures.revocations(20, listOf("a", "b"))))
        assertFalse(store.accept(Fixtures.revocations(15, emptyList())), "an older list must not un-revoke")
        assertFalse(store.accept(Fixtures.revocations(20, emptyList())))
        assertEquals(setOf("a", "b"), store.list.ids)
    }

    @Test fun unsignedOrForgedListsAreIgnored() {
        val store = RevocationStore(keys)
        assertFalse(store.accept("BLDR1.${Fixtures.b64("""{"iat":5,"ids":["x"]}""")}.${Fixtures.sign("other")}"))
        assertFalse(store.accept("garbage"))
        assertTrue(store.list.ids.isEmpty())
    }

    @Test fun listsFromAnotherKeyAreIgnored() {
        val store = RevocationStore(listOf(Fixtures.otherPublicKey))
        assertFalse(store.accept(Fixtures.revocations(10, listOf("a"))))
    }

    @Test fun aMissingListNeverLocksAnyone() {
        val store = RevocationStore(keys)
        assertNull(LicenceVerifier(keys).verify(Fixtures.key(), store.list.ids).let { (it as? LicenceStatus.Invalid)?.reason })
    }
}

class DebugKeyPinTest {
    /** app/build.gradle.kts pins the public half of the test key for debug builds; it must match the fixtures. */
    @Test fun theDebugBuildPinMatchesTheFixtureKey() {
        assertEquals("dVxMuSVsp83ErP3Gz-7ahJAX5bn5UU6ZGRvWfgsNQnY", java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(Fixtures.publicKey))
    }
}
