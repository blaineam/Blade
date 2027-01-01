package com.wemiller.blade.bridge

import com.wemiller.blade.licence.LicenceFormat
import com.wemiller.blade.licence.LicenceStatus

/** Maps a verified licence to the product ids the page understands. A gift key (`all`) also reports `all`. */
object Entitlements {
    /**
     * Whether taking [incoming] would overwrite a different stored key that still unlocks something. A link can come from anywhere,
     * so the app asks before doing that. A key that is not good is left to the normal refusal, and nothing is asked.
     */
    fun replacesWorkingKey(stored: String?, incoming: String, verify: (String) -> LicenceStatus): Boolean {
        if (stored == null || stored.trim() == incoming.trim()) return false
        return productsFor(verify(stored)).isNotEmpty() && productsFor(verify(incoming)).isNotEmpty()
    }

    fun productsFor(status: LicenceStatus?): Set<String> {
        val claims = when (status) { is LicenceStatus.Active -> status.claims; is LicenceStatus.Grace -> status.claims; else -> return emptySet() }
        val ids = claims.features.filter { it == LicenceFormat.FEATURE_ALL || ProductId.isValid(it) }.toMutableSet()
        if (LicenceFormat.FEATURE_ALL in ids) ids += ProductId.PRO
        return ids
    }
}
