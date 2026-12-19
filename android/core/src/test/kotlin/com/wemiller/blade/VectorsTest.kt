package com.wemiller.blade

import com.wemiller.blade.licence.*

import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.json.JSONArray
import org.json.JSONObject

/** Runs the shared vectors/vectors.json; the TypeScript and Swift verifiers run the same file. */
class VectorsTest {
    private val vectors = JSONObject(javaClass.getResource("/vectors.json")!!.readText())
    private fun keys(a: JSONArray) = (0 until a.length()).map { Base64.getUrlDecoder().decode(a.getString(it)) }
    private fun strings(a: JSONArray) = (0 until a.length()).map { a.getString(it) }

    @Test fun licenceVectors() {
        val cases = vectors.getJSONArray("licences")
        assertTrue(cases.length() >= 30)
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val name = c.getString("name")
            val v = LicenceVerifier(keys(c.getJSONArray("keys")), c.getString("prefix"), c.getString("product"), c.getLong("graceSeconds"))
            val acct = if (c.isNull("expectedAccount")) null else c.getString("expectedAccount")
            val s = v.verify(c.getString("token"), c.getLong("now"), acct, strings(c.getJSONArray("revoked")).toSet())
            val e = c.getJSONObject("expect")
            val got = when (s) { is LicenceStatus.Active -> "active"; is LicenceStatus.Grace -> "grace"; is LicenceStatus.Invalid -> "invalid" }
            assertEquals(e.getString("status"), got, name)
            if (s is LicenceStatus.Invalid) assertEquals(e.getString("reason"), s.reason.name.lowercase(), name)
            val claims = when (s) { is LicenceStatus.Active -> s.claims; is LicenceStatus.Grace -> s.claims; else -> null }
            if (claims != null) {
                if (e.has("id")) assertEquals(e.getString("id"), claims.id, name)
                if (e.has("account")) assertEquals(e.getString("account"), claims.account, name)
                if (e.has("features")) assertEquals(strings(e.getJSONArray("features")).toSet(), claims.features, name)
                if (e.has("holder")) assertEquals(e.getString("holder"), claims.holder, name)
            }
            if (s is LicenceStatus.Grace) assertEquals(e.getLong("graceEndsAt"), s.graceEndsAt, name)
        }
    }

    @Test fun revocationSequence() {
        val r = vectors.getJSONObject("revocations")
        val store = RevocationStore(keys(r.getJSONArray("keys")), r.getString("prefix"))
        val steps = r.getJSONArray("steps")
        for (i in 0 until steps.length()) {
            val s = steps.getJSONObject(i)
            val name = s.getString("name")
            assertEquals(s.getBoolean("accepted"), store.accept(s.getString("text")), name)
            assertEquals(strings(s.getJSONArray("ids")).toSet(), store.list.ids, name)
            assertEquals(s.getLong("issued"), store.list.issued, name)
        }
    }
}
