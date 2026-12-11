package com.wemiller.blade.licence

import java.util.Base64
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Offline-verifiable Blade licence: `BLD1.<claims>.<signature>`.
 *
 * `claims` is unpadded base64url JSON `{"v":1,"id":"<order id>","p":"blade","f":["pro_launch"],"iat":<unix>,"h":"<masked holder>"}`
 * and the signature is Ed25519 over the ASCII text `BLD1.<claims>`. It is the same shape as the other licence keys
 * minted by the licence worker. The app embeds public keys only and never talks to a network to check a key.
 * See docs/LICENCE.md.
 */
object LicenceFormat {
    const val PREFIX = "BLD1"
    const val REVOCATION_PREFIX = "BLDR1"
    const val PRODUCT = "blade"
    /** A gift or comp key: every product, including ones added later. */
    const val FEATURE_ALL = "all"
}

/** The signed payload. A one-time purchase has no expiry. */
data class Claims(
    val id: String,
    val product: String,
    val features: Set<String>,
    val issued: Long,
    val holder: String,
)

enum class Reason { MALFORMED, SIGNATURE, PRODUCT, REVOKED }

sealed interface LicenceStatus {
    data class Active(val claims: Claims) : LicenceStatus
    data class Invalid(val reason: Reason, val claims: Claims? = null) : LicenceStatus

    val unlocked: Boolean get() = this is Active
}

class LicenceVerifier(publicKeys: List<ByteArray>, private val product: String = LicenceFormat.PRODUCT) {
    init { require(publicKeys.all { it.size == 32 }) { "Ed25519 public keys are 32 bytes" } }
    private val keys = publicKeys.map { it.copyOf() }

    /** @param revoked ids from the newest signed revocation list the app has seen. */
    fun verify(token: String, revoked: Set<String> = emptySet()): LicenceStatus {
        val parts = token.trim().split('.')
        if (parts.size != 3 || parts[0] != LicenceFormat.PREFIX) return LicenceStatus.Invalid(Reason.MALFORMED)
        val sig = decode(parts[2])?.takeIf { it.size == 64 } ?: return LicenceStatus.Invalid(Reason.MALFORMED)
        if (!anyKeyVerifies(keys, "${parts[0]}.${parts[1]}".toByteArray(Charsets.US_ASCII), sig)) {
            return LicenceStatus.Invalid(Reason.SIGNATURE)
        }
        val claims = parseClaims(parts[1]) ?: return LicenceStatus.Invalid(Reason.MALFORMED)
        if (claims.product != product) return LicenceStatus.Invalid(Reason.PRODUCT, claims)
        if (claims.id in revoked) return LicenceStatus.Invalid(Reason.REVOKED, claims)
        return LicenceStatus.Active(claims)
    }

    private fun parseClaims(b64: String): Claims? {
        val raw = decode(b64) ?: return null
        return try {
            val o = JSONObject(String(raw, Charsets.UTF_8))
            if (o.optInt("v") != 1) return null
            val id = o.optString("id")
            if (id.isEmpty()) return null
            val f = o.optJSONArray("f") ?: JSONArray()
            Claims(
                id = id, product = o.optString("p"),
                features = (0 until f.length()).map { f.getString(it) }.toSet(),
                issued = o.optLong("iat"), holder = o.optString("h"),
            )
        } catch (_: JSONException) { null }
    }
}

private val strictUrl = Base64.getUrlDecoder()

/** Strict, unpadded base64url; anything else (padding, standard alphabet, whitespace) is rejected. */
internal fun decode(s: String): ByteArray? {
    if (s.isEmpty() || s.any { it !in 'A'..'Z' && it !in 'a'..'z' && it !in '0'..'9' && it != '-' && it != '_' }) return null
    return try { strictUrl.decode(s) } catch (_: IllegalArgumentException) { null }
}

internal fun anyKeyVerifies(keys: List<ByteArray>, message: ByteArray, sig: ByteArray): Boolean = keys.any { k ->
    val v = Ed25519Signer()
    v.init(false, Ed25519PublicKeyParameters(k, 0))
    v.update(message, 0, message.size)
    v.verifySignature(sig)
}

/** Public keys are passed to the build as unpadded base64url text, comma separated. */
fun parsePublicKeys(csv: String): List<ByteArray> =
    csv.split(',').map { it.trim() }.filter { it.isNotEmpty() }.map { requireNotNull(decode(it)) { "bad public key" } }
