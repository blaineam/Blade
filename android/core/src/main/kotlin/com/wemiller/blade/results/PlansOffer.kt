package com.wemiller.blade.results

import java.time.LocalDate
import java.time.ZoneId

/** Where the offer keeps its counters. The app backs it with private preferences; tests use a map. */
interface OfferStore {
    fun int(key: String): Int
    fun set(key: String, value: Int)
}

/**
 * When Blade may show its optional plans by itself, as on Apple: only after real use (finished results on several days),
 * never to someone who already has Pro, rarely (three times in all, further apart each time), and only at a calm moment.
 * The sideloaded Android app asks for no store review, so the review rule does not apply here. Pure and unit tested.
 */
class PlansOffer(
    private val store: OfferStore,
    private val daysOfUse: Int = 3,
    private val wins: Int = 5,
    /** One entry per repeat: days and finished results that must pass after the plans were last on screen. */
    private val repeats: List<Pair<Int, Int>> = listOf(30 to 10, 90 to 10),
    private val today: () -> LocalDate = { LocalDate.now(ZoneId.systemDefault()) },
) {
    enum class Decision { SHOW, ALREADY_PAID, NOT_ENOUGH_USE, SEEN_RECENTLY, OFFERED_ENOUGH }

    private fun day(d: LocalDate) = d.year * 10_000 + d.monthValue * 100 + d.dayOfMonth
    val winCount get() = store.int("wins")
    val offers get() = store.int("offers")

    /** A tool finished with a result. */
    fun recordWin() {
        store.set("wins", winCount + 1)
        val t = day(today())
        if (store.int("lastDay") != t) { store.set("lastDay", t); store.set("days", store.int("days") + 1) }
    }

    /** The plans were on screen, by a tap or a locked tool. Starts the wait; uses up no offer. */
    fun recordSeen() {
        store.set("seenDay", day(today()))
        store.set("winsAtSeen", winCount)
    }

    /** The app offered the plans itself. */
    fun recordOffer() { store.set("offers", offers + 1); recordSeen() }

    fun decision(isPro: Boolean): Decision {
        if (isPro) return Decision.ALREADY_PAID
        if (offers > repeats.size) return Decision.OFFERED_ENOUGH
        if (store.int("days") < daysOfUse || winCount < wins) return Decision.NOT_ENOUGH_USE
        val seen = store.int("seenDay")
        if (seen != 0) {
            val (gapDays, gapWins) = if (repeats.isEmpty()) 30 to 0 else repeats[maxOf(0, offers - 1)]
            val then = LocalDate.of(seen / 10_000, seen / 100 % 100, seen % 100)
            val passed = maxOf(0L, today().toEpochDay() - then.toEpochDay())
            if (passed < gapDays || winCount - store.int("winsAtSeen") < gapWins) return Decision.SEEN_RECENTLY
        }
        return Decision.SHOW
    }
}
