package com.wemiller.blade

import com.wemiller.blade.licence.HttpAnswer
import com.wemiller.blade.licence.HttpTransport
import com.wemiller.blade.licence.LicenceSync
import com.wemiller.blade.licence.LicenceTransport
import com.wemiller.blade.licence.RefreshResult
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

private const val NOW = 1_800_000_000L
private const val DAY = 86_400L

class LicenceSyncTest {
    private class Fake(var answer: HttpAnswer) : LicenceTransport {
        var posts = 0; var lastBearer = ""; var lastBody = ""; var lastUrl = ""
        override fun post(url: String, bearer: String, jsonBody: String): HttpAnswer { posts++; lastUrl = url; lastBearer = bearer; lastBody = jsonBody; return answer }
        override fun get(url: String): HttpAnswer { lastUrl = url; return answer }
    }
    private fun sync(t: LicenceTransport) = LicenceSync("https://example.test/", listOf(Fixtures.publicKey), t)
    private fun answerWith(token: String) = HttpAnswer(200, """{"licence":"$token","expires":1}""")

    @Test fun aLicenceWithTimeLeftIsNotRefreshed() {
        val t = Fake(HttpAnswer(0, ""))
        assertEquals(RefreshResult.NotNeeded, sync(t).refresh(Fixtures.key(exp = NOW + 14 * DAY), NOW))
        assertEquals(RefreshResult.NotNeeded, sync(t).refresh(Fixtures.key(exp = 0), NOW))
        assertEquals(0, t.posts)
    }

    @Test fun aLicenceNearItsEndIsExchangedAndOnlyTheLicenceIsSent() {
        val old = Fixtures.key(exp = NOW + 3 * DAY)
        val fresh = Fixtures.key(exp = NOW + 14 * DAY)
        val t = Fake(answerWith(fresh))
        assertEquals(RefreshResult.Refreshed(fresh), sync(t).refresh(old, NOW))
        assertEquals("https://example.test/v1/licence/refresh", t.lastUrl)
        assertEquals(old, t.lastBearer)
        assertEquals("""{"app":"blade-direct"}""", t.lastBody)
    }

    @Test fun anExpiredLicenceInItsGraceWeekIsStillExchanged() {
        val t = Fake(answerWith(Fixtures.key(exp = NOW + 14 * DAY)))
        assertIs<RefreshResult.Refreshed>(sync(t).refresh(Fixtures.key(exp = NOW - 2 * DAY), NOW))
    }

    @Test fun aForgedAnswerIsNeverAccepted() {
        val forged = Fixtures.key(exp = NOW + 14 * DAY, signer = Fixtures.otherSigner())
        assertEquals(RefreshResult.Unavailable, sync(Fake(answerWith(forged))).refresh(Fixtures.key(exp = NOW + DAY), NOW))
        assertEquals(RefreshResult.Unavailable, sync(Fake(HttpAnswer(200, "not json"))).refresh(Fixtures.key(exp = NOW + DAY), NOW))
    }

    @Test fun offlineAndServerErrorsChangeNothingAndRefusalsAreReported() {
        val near = Fixtures.key(exp = NOW + DAY)
        assertEquals(RefreshResult.Unavailable, sync(Fake(HttpAnswer(0, ""))).refresh(near, NOW))
        assertEquals(RefreshResult.Unavailable, sync(Fake(HttpAnswer(503, ""))).refresh(near, NOW))
        assertEquals(RefreshResult.Refused(403), sync(Fake(HttpAnswer(403, """{"error":"revoked"}"""))).refresh(near, NOW))
    }

    @Test fun aLicenceFromAnotherSignerIsNeverSent() {
        val t = Fake(HttpAnswer(200, "{}"))
        assertEquals(RefreshResult.NotNeeded, sync(t).refresh(Fixtures.key(exp = NOW + DAY, signer = Fixtures.otherSigner()), NOW))
        assertEquals(0, t.posts)
    }

    @Test fun theRevocationListIsFetchedFromTheProductPath() {
        val list = Fixtures.revocations(10, listOf("lic_x"))
        val t = Fake(HttpAnswer(200, list))
        assertEquals(list, sync(t).fetchRevocations())
        assertEquals("https://example.test/v1/revocations/blade", t.lastUrl)
        assertNull(sync(Fake(HttpAnswer(200, "<html>captive portal</html>"))).fetchRevocations())
        assertNull(sync(Fake(HttpAnswer(0, ""))).fetchRevocations())
    }

    @Test fun theRealTransportTalksHttpAndSurvivesAnUnreachableHost() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        var seenAuth = ""
        server.createContext("/v1/licence/refresh") { ex ->
            seenAuth = ex.requestHeaders.getFirst("Authorization").orEmpty()
            val body = """{"licence":"x"}""".toByteArray(); ex.sendResponseHeaders(200, body.size.toLong()); ex.responseBody.use { it.write(body) }
        }
        server.start()
        try {
            val a = HttpTransport().post("http://127.0.0.1:${server.address.port}/v1/licence/refresh", "tok", "{}")
            assertEquals(200, a.code); assertTrue(a.text.contains("licence")); assertEquals("Bearer tok", seenAuth)
        } finally { server.stop(0) }
        assertEquals(0, HttpTransport().get("http://127.0.0.1:1/").code)
    }
}
