package com.wemiller.blade

import com.wemiller.blade.results.OfferStore
import com.wemiller.blade.results.PlansOffer
import com.wemiller.blade.results.PlansOffer.Decision
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals

class PlansOfferTest {
    private class MapStore : OfferStore {
        val m = HashMap<String, Int>()
        override fun int(key: String) = m[key] ?: 0
        override fun set(key: String, value: Int) { m[key] = value }
    }
    private var day = LocalDate.of(2026, 12, 1)
    private fun offer() = PlansOffer(MapStore(), today = { day })

    @Test fun fiveResultsOnThreeDaysEarnTheFirstOffer() {
        val o = offer()
        repeat(4) { o.recordWin() }
        assertEquals(Decision.NOT_ENOUGH_USE, o.decision(false))
        day = day.plusDays(1); o.recordWin()
        assertEquals(Decision.NOT_ENOUGH_USE, o.decision(false)) // five results but two days
        day = day.plusDays(1); o.recordWin()
        assertEquals(Decision.SHOW, o.decision(false))
    }

    @Test fun neverToSomeoneWhoPaid() {
        val o = offer()
        repeat(3) { day = day.plusDays(1); repeat(2) { o.recordWin() } }
        assertEquals(Decision.SHOW, o.decision(false))
        assertEquals(Decision.ALREADY_PAID, o.decision(true))
    }

    @Test fun threeTimesInAllAndFurtherApartEachTime() {
        val o = offer()
        repeat(3) { day = day.plusDays(1); repeat(2) { o.recordWin() } }
        o.recordOffer()
        assertEquals(Decision.SEEN_RECENTLY, o.decision(false))
        day = day.plusDays(31); repeat(10) { o.recordWin() }
        assertEquals(Decision.SHOW, o.decision(false))
        o.recordOffer()
        day = day.plusDays(89); repeat(10) { o.recordWin() }
        assertEquals(Decision.SEEN_RECENTLY, o.decision(false))
        day = day.plusDays(1)
        assertEquals(Decision.SHOW, o.decision(false))
        o.recordOffer()
        day = day.plusDays(400); repeat(50) { o.recordWin() }
        assertEquals(Decision.OFFERED_ENOUGH, o.decision(false))
    }

    @Test fun plansOpenedByTheUserStartTheWaitButUseNoOffer() {
        val o = offer()
        repeat(3) { day = day.plusDays(1); repeat(2) { o.recordWin() } }
        o.recordSeen()
        assertEquals(0, o.offers)
        assertEquals(Decision.SEEN_RECENTLY, o.decision(false))
    }
}
