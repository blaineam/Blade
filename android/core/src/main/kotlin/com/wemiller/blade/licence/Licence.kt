package com.wemiller.blade.licence

import java.util.Base64
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Copied from the shared licensing service's Kotlin client (Licensing/clients/kotlin); keep it identical so the shared vectors
 * (core/src/test/resources/vectors.json) stay meaningful. Blade-specific constants live in LicenceFormat.kt.
 *
 * Verification-only client for licence format v1 (docs/LICENCE-FORMAT.md):
 * `<PREFIX>.<base64url claims>.<base64url Ed25519 signature>`. Never signs, never touches the network.
 * Behaviour is pinned by the shared vectors/vectors.json.
 */
data class Claims(
    val id: String,
    val product: String,
    val features: Set<String>,
    val account: String,
    val issued: Long,
    val expires: Long,
    val holder: String,
)

enum class Reason { MALFORMED, SIGNATURE, PRODUCT, EXPIRED, REVOKED, ACCOUNT_MISMATCH }

sealed interface LicenceStatus {
    data class Active(val claims: Claims) : LicenceStatus
    data class Grace(val claims: Claims, val graceEndsAt: Long) : LicenceStatus
    data class Invalid(val reason: Reason, val claims: Claims? = null) : LicenceStatus

    val unlocked: Boolean get() = this is Active || this is Grace
}

class LicenceVerifier(
    publicKeys: List<ByteArray>,
    private val prefix: String,
    private val product: String,
    val graceSeconds: Long = DEFAULT_GRACE_SECONDS,
) {
    init { require(publicKeys.all { it.size == 32 }) { "Ed25519 public keys are 32 bytes" } }
    private val keys = publicKeys.map { it.copyOf() }

    fun verify(token: String, nowSeconds: Long, expectedAccount: String? = null, revoked: Set<String> = emptySet()): LicenceStatus {
        val parts = token.trim().split('.')
        if (parts.size != 3 || parts[0] != prefix) return LicenceStatus.Invalid(Reason.MALFORMED)
        val sig = strictBase64Url(parts[2])?.takeIf { it.size == 64 } ?: return LicenceStatus.Invalid(Reason.MALFORMED)
        if (!anyKeyVerifies(keys, "${parts[0]}.${parts[1]}".toByteArray(Charsets.US_ASCII), sig)) return LicenceStatus.Invalid(Reason.SIGNATURE)
        val claims = parseClaims(parts[1]) ?: return LicenceStatus.Invalid(Reason.MALFORMED)
        if (claims.product != product) return LicenceStatus.Invalid(Reason.PRODUCT, claims)
        if (claims.id in revoked) return LicenceStatus.Invalid(Reason.REVOKED, claims)
        if (expectedAccount != null && expectedAccount != claims.account) return LicenceStatus.Invalid(Reason.ACCOUNT_MISMATCH, claims)
        if (claims.expires == 0L || nowSeconds < claims.expires) return LicenceStatus.Active(claims)
        val graceEnd = claims.expires + graceSeconds
        return if (nowSeconds < graceEnd) LicenceStatus.Grace(claims, graceEnd) else LicenceStatus.Invalid(Reason.EXPIRED, claims)
    }

    private fun parseClaims(b64: String): Claims? {
        val raw = strictBase64Url(b64) ?: return null
        return try {
            val o = JSONObject(String(raw, Charsets.UTF_8))
            if (o.optInt("v") != 1) return null
            val id = o.optString("id"); val account = o.optString("a")
            if (id.isEmpty() || account.isEmpty()) return null
            val f = o.optJSONArray("f") ?: JSONArray()
            Claims(
                id = id, product = o.optString("p"), features = (0 until f.length()).map { f.getString(it) }.toSet(),
                account = account, issued = o.optLong("iat"), expires = o.optLong("exp", 0L), holder = o.optString("h"),
            )
        } catch (_: JSONException) { null }
    }

    companion object { const val DEFAULT_GRACE_SECONDS: Long = 7 * 24 * 3600 }
}

data class RevocationList(val issued: Long, val ids: Set<String>)

/** Keeps the newest validly signed list. An older, equal or forged list is ignored; revocation only ever adds. */
class RevocationStore(private val keys: List<ByteArray>, licencePrefix: String) {
    private val prefix = licencePrefix.dropLast(1) + "R1"
    var list: RevocationList = RevocationList(0, emptySet()); private set

    fun accept(text: String): Boolean {
        val parts = text.trim().split('.')
        if (parts.size != 3 || parts[0] != prefix) return false
        val sig = strictBase64Url(parts[2])?.takeIf { it.size == 64 } ?: return false
        if (!anyKeyVerifies(keys, "${parts[0]}.${parts[1]}".toByteArray(Charsets.US_ASCII), sig)) return false
        val body = strictBase64Url(parts[1]) ?: return false
        val parsed = try {
            val o = JSONObject(String(body, Charsets.UTF_8))
            val a = o.optJSONArray("ids") ?: return false
            RevocationList(o.optLong("iat"), (0 until a.length()).map { a.getString(it) }.toSet())
        } catch (_: JSONException) { return false }
        if (parsed.issued <= list.issued) return false
        list = parsed
        return true
    }
}

private val urlDecoder = Base64.getUrlDecoder()
private val urlEncoder = Base64.getUrlEncoder().withoutPadding()

/** Strict unpadded base64url: padding, the standard alphabet, whitespace, empty and non-canonical input are rejected. */
internal fun strictBase64Url(s: String): ByteArray? {
    if (s.isEmpty() || s.any { it !in 'A'..'Z' && it !in 'a'..'z' && it !in '0'..'9' && it != '-' && it != '_' }) return null
    return try {
        val b = urlDecoder.decode(s)
        if (urlEncoder.encodeToString(b) == s) b else null
    } catch (_: IllegalArgumentException) { null }
}

internal fun anyKeyVerifies(keys: List<ByteArray>, message: ByteArray, sig: ByteArray): Boolean = keys.any { k ->
    val v = Ed25519Signer()
    v.init(false, Ed25519PublicKeyParameters(k, 0))
    v.update(message, 0, message.size)
    v.verifySignature(sig)
}
