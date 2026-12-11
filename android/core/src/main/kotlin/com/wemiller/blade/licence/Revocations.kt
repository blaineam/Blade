package com.wemiller.blade.licence

import org.json.JSONException
import org.json.JSONObject

/** A signed list of refunded or revoked licence ids: `BLDR1.<{iat, ids}>.<sig>`. */
data class RevocationList(val issued: Long, val ids: Set<String>)

/**
 * Keeps the newest signed list the app has seen. An older list is never accepted (a replayed old list cannot
 * un-revoke), and a missing or failed fetch never locks anyone out: revocation only ever adds ids.
 */
class RevocationStore(private val keys: List<ByteArray>, private var current: RevocationList = RevocationList(0, emptySet())) {
    val list: RevocationList get() = current

    /** @return true when [text] was a valid, newer list and replaced the stored one. */
    fun accept(text: String): Boolean {
        val parts = text.trim().split('.')
        if (parts.size != 3 || parts[0] != LicenceFormat.REVOCATION_PREFIX) return false
        val sig = decode(parts[2])?.takeIf { it.size == 64 } ?: return false
        if (!anyKeyVerifies(keys, "${parts[0]}.${parts[1]}".toByteArray(Charsets.US_ASCII), sig)) return false
        val body = decode(parts[1]) ?: return false
        val parsed = try {
            val o = JSONObject(String(body, Charsets.UTF_8))
            val a = o.optJSONArray("ids") ?: return false
            RevocationList(o.optLong("iat"), (0 until a.length()).map { a.getString(it) }.toSet())
        } catch (_: JSONException) { return false }
        if (parsed.issued <= current.issued) return false
        current = parsed
        return true
    }
}
