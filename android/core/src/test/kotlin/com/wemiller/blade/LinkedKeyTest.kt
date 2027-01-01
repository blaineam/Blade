package com.wemiller.blade

import com.wemiller.blade.licence.LicenceFormat
import com.wemiller.blade.licence.LinkedKey
import kotlin.test.Test
import kotlin.test.assertEquals

private const val NOW = 1_800_000_100L
private const val DAY = 24 * 3600L

class LinkedKeyTest {
    private val verifier = LicenceFormat.verifier(listOf(Fixtures.publicKey))
    private fun decide(current: String?, offered: String, revoked: Set<String> = emptySet()) =
        LinkedKey.decide(current?.let { verifier.verify(it, NOW, null, revoked) }, verifier.verify(offered, NOW, null, revoked))

    private val lifetime = Fixtures.key(id = "lic_own")
    private val monthly = Fixtures.key(id = "lic_month", exp = NOW + 30 * DAY)

    @Test fun withoutAWorkingKeyTheLinkIsTaken() {
        assertEquals(LinkedKey.ACCEPT, decide(null, monthly))
        assertEquals(LinkedKey.ACCEPT, decide("not a key", monthly))
        assertEquals(LinkedKey.ACCEPT, decide(Fixtures.key(exp = NOW - 8 * DAY), monthly), "ended")
        assertEquals(LinkedKey.ACCEPT, decide(lifetime, monthly, revoked = setOf("lic_own")), "refunded")
    }

    @Test fun theSameKeyAgainNeedsNoQuestion() = assertEquals(LinkedKey.ACCEPT, decide(lifetime, lifetime))

    @Test fun aRefusedKeyGoesThroughTheUsualCheckWhichStoresNothing() {
        assertEquals(LinkedKey.ACCEPT, decide(lifetime, "not a key"))
        assertEquals(LinkedKey.ACCEPT, decide(lifetime, Fixtures.key(id = "lic_gone"), revoked = setOf("lic_gone")))
    }

    @Test fun anEqualOrBetterKeyIsOffered() {
        assertEquals(LinkedKey.ASK, decide(lifetime, Fixtures.key(id = "lic_other")))
        assertEquals(LinkedKey.ASK, decide(monthly, lifetime))
        assertEquals(LinkedKey.ASK, decide(monthly, Fixtures.key(id = "lic_year", exp = NOW + 365 * DAY)))
        assertEquals(LinkedKey.ASK, decide(Fixtures.key(exp = NOW - DAY), monthly), "in the week after its end")
        assertEquals(LinkedKey.ASK, decide(lifetime, Fixtures.key(id = "lic_gift", features = listOf("all"))))
    }

    @Test fun aLesserKeyNeverReplacesAWorkingOne() {
        assertEquals(LinkedKey.KEEP, decide(lifetime, monthly))
        assertEquals(LinkedKey.KEEP, decide(monthly, Fixtures.key(id = "lic_week", exp = NOW + 7 * DAY)))
        assertEquals(LinkedKey.KEEP, decide(Fixtures.key(features = listOf("all")), Fixtures.key(id = "lic_other")))
        assertEquals(LinkedKey.KEEP, decide(Fixtures.key(features = listOf("pro_launch", "pack_extra")), Fixtures.key(id = "lic_other")))
    }
}
