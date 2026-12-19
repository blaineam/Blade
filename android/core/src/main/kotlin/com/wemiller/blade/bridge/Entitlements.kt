package com.wemiller.blade.bridge

import com.wemiller.blade.licence.LicenceFormat
import com.wemiller.blade.licence.LicenceStatus

/** Maps a verified licence to the product ids the page understands. A gift key (`all`) also reports `all`. */
object Entitlements {
    fun productsFor(status: LicenceStatus?): Set<String> {
        val claims = when (status) { is LicenceStatus.Active -> status.claims; is LicenceStatus.Grace -> status.claims; else -> return emptySet() }
        val ids = claims.features.filter { it == LicenceFormat.FEATURE_ALL || ProductId.isValid(it) }.toMutableSet()
        if (LicenceFormat.FEATURE_ALL in ids) ids += ProductId.PRO
        return ids
    }
}
