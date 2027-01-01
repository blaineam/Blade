package com.wemiller.blade.licence

/**
 * What a `blade://license` link may do to the key already on the device. A link can come from any page, so it never swaps a working
 * key by itself: a key that unlocks as much for at least as long is offered, anything less leaves the current one in place.
 */
enum class LinkedKey {
    /** Nothing working is stored (or it is the same key), or the link's key is refused with its reason: go through the usual check. */
    ACCEPT,
    /** Both keys work: the person decides. */
    ASK,
    /** The current key unlocks more or lasts longer: it stays. */
    KEEP;

    companion object {
        fun decide(current: LicenceStatus?, offered: LicenceStatus): LinkedKey {
            val now = current?.working ?: return ACCEPT
            val next = offered.working ?: return ACCEPT
            if (now == next) return ACCEPT
            val covers = LicenceFormat.FEATURE_ALL in next.features || next.features.containsAll(now.features)
            return if (covers && next.end >= now.end) ASK else KEEP
        }

        private val LicenceStatus.working: Claims?
            get() = when (this) { is LicenceStatus.Active -> claims; is LicenceStatus.Grace -> claims; is LicenceStatus.Invalid -> null }

        /** A licence without an end counts as the longest. */
        private val Claims.end: Long get() = if (expires == 0L) Long.MAX_VALUE else expires
    }
}
