package com.wemiller.blade.licence

/** Blade's constants for the shared licence format (docs/LICENCE.md). */
object LicenceFormat {
    const val PREFIX = "BLD1"
    /** The licensing service's client app id for this build (the `p` claim). */
    const val APP_ID = "blade-direct"
    /** The service's product id, used to fetch the revocation list. */
    const val PRODUCT = "blade"
    /** A gift or comp key: every product, including ones added later. */
    const val FEATURE_ALL = "all"

    /** Public keys are passed to the build as unpadded base64url text, comma separated. */
    fun parsePublicKeys(csv: String): List<ByteArray> =
        csv.split(',').map { it.trim() }.filter { it.isNotEmpty() }.map { requireNotNull(strictBase64Url(it)) { "bad public key" } }

    fun verifier(keys: List<ByteArray>) = LicenceVerifier(keys, PREFIX, APP_ID)
}
