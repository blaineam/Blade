package com.wemiller.blade.licence

import java.net.HttpURLConnection
import java.net.URI
import org.json.JSONException
import org.json.JSONObject

/** A plain HTTP answer. `code` is 0 when the request never completed (offline, timeout). */
data class HttpAnswer(val code: Int, val text: String)

/** The only network the licence code uses. Replaced by a fake in tests. */
interface LicenceTransport {
    fun post(url: String, bearer: String, jsonBody: String): HttpAnswer
    fun get(url: String): HttpAnswer
}

/** Real transport: short timeouts, no redirects followed to other hosts, nothing but the licence leaves the device. */
class HttpTransport : LicenceTransport {
    override fun post(url: String, bearer: String, jsonBody: String): HttpAnswer = call(url) { c ->
        c.requestMethod = "POST"
        c.doOutput = true
        c.setRequestProperty("Content-Type", "application/json")
        c.setRequestProperty("Authorization", "Bearer $bearer")
        c.outputStream.use { it.write(jsonBody.toByteArray(Charsets.UTF_8)) }
    }

    override fun get(url: String): HttpAnswer = call(url) { it.requestMethod = "GET" }

    private fun call(url: String, setup: (HttpURLConnection) -> Unit): HttpAnswer {
        val c = URI(url).toURL().openConnection() as HttpURLConnection
        return try {
            c.connectTimeout = 15_000
            c.readTimeout = 15_000
            c.instanceFollowRedirects = false
            setup(c)
            val code = c.responseCode
            val stream = if (code in 200..299) c.inputStream else c.errorStream
            HttpAnswer(code, stream?.use { String(it.readBytes(), Charsets.UTF_8) }.orEmpty())
        } catch (_: java.io.IOException) {
            HttpAnswer(0, "")
        } finally {
            c.disconnect()
        }
    }
}

sealed interface RefreshResult {
    /** The licence is fine for now (no expiry, or plenty of time left). */
    data object NotNeeded : RefreshResult
    /** A fresh licence, already verified against the pinned keys. */
    data class Refreshed(val token: String) : RefreshResult
    /** The service refused it (revoked, too old, unknown); the licence is left as it is and expires on its own terms. */
    data class Refused(val code: Int) : RefreshResult
    /** Offline or a server problem: try again later. Never changes the person's access. */
    data object Unavailable : RefreshResult
}

/**
 * Talks to the licensing service for exactly two things: exchanging the current licence for a fresh one, and fetching the
 * signed revocation list. Both answers are verified against the pinned public keys before use; the server's word alone is never
 * trusted. Nothing about the person or the device is sent except the licence itself.
 */
class LicenceSync(
    private val baseUrl: String,
    private val keys: List<ByteArray>,
    private val transport: LicenceTransport = HttpTransport(),
    /** Refresh once this little time is left on the licence (seconds). */
    private val refreshWithin: Long = 7 * 24 * 3600,
) {
    private val verifier = LicenceFormat.verifier(keys)
    private val base = baseUrl.trimEnd('/')

    fun refresh(token: String, now: Long): RefreshResult {
        val status = verifier.verify(token, now)
        val claims = when (status) {
            is LicenceStatus.Active -> status.claims
            is LicenceStatus.Grace -> status.claims
            is LicenceStatus.Invalid -> if (status.reason == Reason.EXPIRED) status.claims else null
        } ?: return RefreshResult.NotNeeded
        if (status is LicenceStatus.Active && (claims.expires == 0L || claims.expires - now > refreshWithin)) return RefreshResult.NotNeeded
        val answer = transport.post("$base/v1/licence/refresh", token.trim(), """{"app":"${LicenceFormat.APP_ID}"}""")
        if (answer.code == 0 || answer.code >= 500) return RefreshResult.Unavailable
        if (answer.code !in 200..299) return RefreshResult.Refused(answer.code)
        val fresh = try { JSONObject(answer.text).optString("licence") } catch (_: JSONException) { "" }
        return if (verifier.verify(fresh, now) is LicenceStatus.Active) RefreshResult.Refreshed(fresh.trim()) else RefreshResult.Unavailable
    }

    /** The signed list text, or null when offline or the answer is not a list. The caller passes it to RevocationStore. */
    fun fetchRevocations(): String? {
        val answer = transport.get("$base/v1/revocations/${LicenceFormat.PRODUCT}")
        return answer.text.takeIf { answer.code in 200..299 && it.startsWith("${LicenceFormat.PREFIX.dropLast(1)}R1.") }
    }
}
