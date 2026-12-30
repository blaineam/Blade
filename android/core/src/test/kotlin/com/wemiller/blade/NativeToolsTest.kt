package com.wemiller.blade

import com.sun.net.httpserver.HttpServer
import com.wemiller.blade.nativetools.Dns
import com.wemiller.blade.nativetools.NativeTools
import com.wemiller.blade.nativetools.Network
import com.wemiller.blade.nativetools.Policy
import com.wemiller.blade.nativetools.RateLimiter
import com.wemiller.blade.nativetools.ToolRefusal
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.security.KeyStore
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import kotlin.concurrent.thread
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue
import org.json.JSONObject

class PolicyTest {
    @Test fun hostsAreValidatedAndNormalised() {
        assertEquals("example.com", Policy.host("  Example.COM. "))
        assertEquals("192.168.1.10", Policy.host("192.168.1.10"))
        for (bad in listOf("", "http://x.com", "a b", "x.com/path", "user@x.com", "999.1.1.1", "-x.com", "a..b")) assertFailsWith<ToolRefusal>(bad) { Policy.host(bad) }
    }

    @Test fun localAddressesAreTheOnesInsideTheOwnNetwork() {
        for (ok in listOf("127.0.0.1", "10.1.2.3", "192.168.0.5", "172.16.0.1", "169.254.1.1", "100.64.0.1")) assertTrue(Policy.isLocal(InetAddress.getByName(ok)), ok)
        for (no in listOf("8.8.8.8", "1.1.1.1", "93.184.216.34")) assertTrue(!Policy.isLocal(InetAddress.getByName(no)), no)
    }

    @Test fun portListsAreCappedByWhereTheHostIs() {
        assertEquals(listOf(22, 80, 443), Policy.ports("22, 80,443", false))
        assertEquals((8000..8010).toList(), Policy.ports("8000-8010", true))
        assertFailsWith<ToolRefusal> { Policy.ports("1-6", false) }
        assertFailsWith<ToolRefusal> { Policy.ports("1-65535", true) }
        for (bad in listOf("", "0", "65536", "a", "80-70", "1-2-3")) assertFailsWith<ToolRefusal>(bad) { Policy.ports(bad, true) }
    }

    @Test fun theRateLimiterRefusesTooFastRepeatsAndConcurrentRuns() {
        var now = 10_000L
        val r = RateLimiter(1_000) { now }
        r.run("x") { }
        assertFailsWith<ToolRefusal> { r.run("x") { } }
        now = 11_500; r.run("x") { }
        r.run("y") { }
        now = 20_000
        assertFailsWith<ToolRefusal> { r.run("z") { r.run("z") { } } }
    }
}

class DnsTest {
    init { Network.rate = RateLimiter(0) }
    @Test fun aFakeResolverAnswersMxAndTxtAndTheClientParsesCompression() {
        val server = DatagramSocket(0, InetAddress.getByName("127.0.0.1"))
        val t = thread { repeat(2) {
            val buf = ByteArray(512); val p = DatagramPacket(buf, buf.size); server.receive(p)
            val q = buf.copyOf(p.length); val type = ((q[q.size - 4].toInt() and 0xFF) shl 8) or (q[q.size - 3].toInt() and 0xFF)
            val name = q.copyOfRange(12, q.size - 4)
            val out = java.io.ByteArrayOutputStream()
            out.write(q, 0, 2); out.write(byteArrayOf(0x81.toByte(), 0x80.toByte(), 0, 1, 0, 1, 0, 0, 0, 0))
            out.write(name); out.write(byteArrayOf(0, type.toByte(), 0, 1))
            out.write(byteArrayOf(0xC0.toByte(), 12, (type shr 8).toByte(), type.toByte(), 0, 1, 0, 0, 0x0E, 0x10))
            if (type == 15) { out.write(byteArrayOf(0, 9, 0, 10, 4, 'm'.code.toByte(), 'a'.code.toByte(), 'i'.code.toByte(), 'l'.code.toByte())); out.write(byteArrayOf(0xC0.toByte(), 12)) ; }
            else { out.write(byteArrayOf(0, 8, 7)); out.write("v=spf1 ".toByteArray()) }
            val bytes = out.toByteArray()
            // fix rdlength for MX: pref(2) + "mail"(5) + pointer(2) = 9, already 9; TXT: 1 + 7 = 8
            server.send(DatagramPacket(bytes, bytes.size, p.socketAddress))
        } }
        try {
            val addr = InetSocketAddress("127.0.0.1", server.localPort)
            val mx = Dns.query(addr, "example.com", 15)
            assertEquals("10 mail.example.com", mx.records.single().data); assertEquals("MX", mx.records.single().type); assertEquals(3600, mx.records.single().ttl)
            val txt = Dns.query(addr, "example.com", 16)
            assertEquals("\"v=spf1 \"", txt.records.single().data)
        } finally { t.join(3000); server.close() }
    }

    @Test fun malformedAnswersAreRefusedNotCrashed() {
        assertFailsWith<ToolRefusal> { Dns.decode(ByteArray(5)) }
        val loop = byteArrayOf(0, 1, 0x81.toByte(), 0x80.toByte(), 0, 1, 0, 0, 0, 0, 0, 0, 0xC0.toByte(), 12, 0, 1, 0, 1)
        assertFailsWith<ToolRefusal> { Dns.decode(loop) }
    }

    @Test fun queriesEncodeNamesAndRefuseOverlongLabels() {
        val q = Dns.encodeQuery(0x1234, "a.bc", 1)
        assertEquals(listOf<Byte>(0x12, 0x34), q.take(2))
        assertEquals(1, q[12].toInt()); assertEquals('a'.code.toByte(), q[13])
        assertFailsWith<IllegalArgumentException> { Dns.encodeQuery(1, "x".repeat(64) + ".com", 1) }
    }
}

class HttpToolTest {
    init { Network.rate = RateLimiter(0) }
    private fun server(): HttpServer = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        createContext("/hello") { ex -> val b = "hello ${ex.requestMethod} ${String(ex.requestBody.readBytes())}".toByteArray(); ex.responseHeaders.add("X-Test", "yes"); ex.sendResponseHeaders(200, b.size.toLong()); ex.responseBody.use { it.write(b) } }
        createContext("/go") { ex -> ex.responseHeaders.add("Location", "/hello"); ex.sendResponseHeaders(302, -1); ex.close() }
        start()
    }

    @Test fun getPostAndRedirectsWork() {
        val s = server(); val base = "http://127.0.0.1:${s.address.port}"
        try {
            val get = Network.http("$base/hello", "GET", "", "", true)
            assertTrue(get.startsWith("GET $base/hello -> 200"), get); assertTrue(get.lowercase().contains("x-test: yes"), get); assertTrue(get.endsWith("hello GET"), get)
                val post = Network.http("$base/hello", "POST", "Content-Type: text/plain", "abc", true)
            assertTrue(post.endsWith("hello POST abc"), post)
                val redirected = Network.http("$base/go", "GET", "", "", true)
            assertTrue(redirected.contains("-> 302") && redirected.contains("/hello -> 200"), redirected)
                val stopped = Network.http("$base/go", "GET", "", "", false)
            assertTrue(stopped.contains("-> 302") && !stopped.contains("-> 200"), stopped)
        } finally { s.stop(0) }
    }

    @Test fun badInputIsRefused() {
        for ((url, method, headers) in listOf(Triple("ftp://x.com/", "GET", ""), Triple("http://u:p@x.com/", "GET", ""), Triple("http://x.com/", "TRACE", ""), Triple("http://x.com/", "GET", "no colon"), Triple("http://x.com/", "GET", "Host: evil"))) {
                assertFailsWith<ToolRefusal>("$url $method $headers") { Network.http(url, method, headers, "", true) }
        }
    }
}

/** The page fetch behind the web tools. The local test server stands in for a public one, so most cases pass a looser address rule. */
class PageFetchTest {
    init { Network.rate = RateLimiter(0) }
    private val anywhere: (InetAddress) -> Boolean = { false }
    private fun server(): HttpServer = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        createContext("/page") { ex -> val b = "<h1>${ex.requestMethod} ${ex.requestHeaders.getFirst("User-Agent")}</h1>".toByteArray(); ex.responseHeaders.add("X-Test", "yes"); ex.sendResponseHeaders(200, b.size.toLong()); ex.responseBody.use { it.write(b) } }
        createContext("/old") { ex -> ex.responseHeaders.add("Location", "/page?x=1"); ex.sendResponseHeaders(301, -1); ex.close() }
        createContext("/loop") { ex -> ex.responseHeaders.add("Location", "/loop"); ex.sendResponseHeaders(302, -1); ex.close() }
        createContext("/file") { ex -> ex.responseHeaders.add("Location", "file:///etc/passwd"); ex.sendResponseHeaders(302, -1); ex.close() }
        createContext("/inside") { ex -> ex.responseHeaders.add("Location", "http://localhost:${address.port}/page"); ex.sendResponseHeaders(302, -1); ex.close() }
        createContext("/gone") { ex -> val b = "not here".toByteArray(); ex.sendResponseHeaders(404, b.size.toLong()); ex.responseBody.use { it.write(b) } }
        createContext("/big") { ex -> ex.sendResponseHeaders(200, 0); try { ex.responseBody.use { o -> repeat(300) { o.write(ByteArray(10_000) { 'a'.code.toByte() }) } } } catch (_: java.io.IOException) { /* the client stopped reading, as it should */ } }
        start()
    }
    private fun <T> withServer(block: (String) -> T): T { val s = server(); return try { block("http://127.0.0.1:${s.address.port}") } finally { s.stop(0) } }

    @Test fun aPageComesBackWithItsFinalAddressStatusHeadersAndBody() = withServer { base ->
        val page = JSONObject(Network.fetch("$base/old", anywhere))
        assertEquals("$base/page?x=1", page.getString("url")); assertEquals(200, page.getInt("status"))
        assertTrue(page.getString("headers").lowercase().lines().contains("x-test: yes"), page.getString("headers"))
        assertTrue(page.getString("body").startsWith("<h1>GET Blade (+https://"), page.getString("body"))
    }

    @Test fun anErrorPageIsStillAPage() = withServer { base ->
        val page = JSONObject(Network.fetch("$base/gone", anywhere))
        assertEquals(404, page.getInt("status")); assertEquals("not here", page.getString("body"))
    }

    @Test fun theBodyIsCutAtTheSameSizeAsOnApple() = withServer { base ->
        assertEquals(Policy.MAX_RESPONSE_BYTES, JSONObject(Network.fetch("$base/big", anywhere)).getString("body").length)
        assertEquals(1_000_000, Policy.MAX_RESPONSE_BYTES); assertEquals(5, Policy.MAX_REDIRECTS)
    }

    @Test fun endlessRedirectsAndOtherSchemesAreRefused() = withServer { base ->
        assertEquals("The page redirected too many times.", assertFailsWith<ToolRefusal> { Network.fetch("$base/loop", anywhere) }.message)
        assertFailsWith<ToolRefusal> { Network.fetch("$base/file", anywhere) }
        for (bad in listOf("", "ftp://example.com/", "file:///etc/passwd", "http://u:p@example.com/", "javascript:alert(1)", "not a url")) assertFailsWith<ToolRefusal>(bad) { Network.fetch(bad, anywhere) }
    }

    @Test fun theOwnNetworkIsNeverRead() {
        val s = server()
        try {
            var asked = 0
            s.createContext("/count") { ex -> asked++; ex.sendResponseHeaders(200, -1); ex.close() }
            for (host in listOf("127.0.0.1:${s.address.port}/count", "localhost:${s.address.port}/count", "[::1]:${s.address.port}/count", "192.168.1.1", "10.0.0.1", "169.254.169.254/latest", "0.0.0.0:${s.address.port}/count"))
                assertTrue(assertFailsWith<ToolRefusal>(host) { Network.fetch("http://$host") }.message!!.contains("public internet"), host)
            assertFailsWith<ToolRefusal> { NativeTools.run(NativeTools.FETCH, "http://127.0.0.1:${s.address.port}/count", JSONObject()) }
            assertEquals(0, asked, "a refused address must not be contacted at all")
        } finally { s.stop(0) }
    }

    @Test fun aPublicPageCannotRedirectIntoTheOwnNetwork() = withServer { base ->
        // The first hop counts as public; the redirect goes to "localhost", which the real rule refuses.
        var hop = 0
        val rule: (InetAddress) -> Boolean = { a -> if (hop++ == 0) false else Policy.isPrivateNetwork(a) }
        assertTrue(assertFailsWith<ToolRefusal> { Network.fetch("$base/inside", rule) }.message!!.contains("public internet"))
    }

    @Test fun privateAddressesAreRecognisedInEveryForm() {
        for (inside in listOf("127.0.0.1", "10.1.2.3", "172.31.0.1", "192.168.0.5", "169.254.169.254", "100.64.0.1", "0.0.0.0", "0.1.2.3", "224.0.0.1", "255.255.255.255", "198.18.0.1", "192.0.0.8",
            "::", "::1", "fe80::1", "fd00::1", "ff02::1", "::ffff:192.168.0.5", "2002:c0a8:0005::1", "64:ff9b::10.0.0.1"))
            assertTrue(Policy.isPrivateNetwork(InetAddress.getByName(inside)), inside)
        for (public in listOf("8.8.8.8", "93.184.216.34", "172.32.0.1", "100.128.0.1", "198.20.0.1", "2606:4700::1111", "64:ff9b::8.8.8.8", "2002:808:808::1"))
            assertTrue(!Policy.isPrivateNetwork(InetAddress.getByName(public)), public)
    }
}

class TlsAndPortsTest {
    init { Network.rate = RateLimiter(0) }
    @Test fun theChainOfALocalTlsServerIsReadWithoutTrustingIt() {
        val ks = KeyStore.getInstance("PKCS12").apply { TlsAndPortsTest::class.java.getResourceAsStream("/tls-test.p12")!!.let { load(it, "changeit".toCharArray()) } }
        val kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply { init(ks, "changeit".toCharArray()) }
        val ctx = SSLContext.getInstance("TLS").apply { init(kmf.keyManagers, null, null) }
        val server = ctx.serverSocketFactory.createServerSocket(0, 5, InetAddress.getByName("127.0.0.1"))
        val t = thread { try { (server.accept() as javax.net.ssl.SSLSocket).use { it.startHandshake(); it.inputStream.read() } } catch (_: Exception) {} }
        try {
            val out = Network.tls("127.0.0.1", server.localPort, now = System.currentTimeMillis())
            assertTrue(out.contains("CN=blade.test"), out); assertTrue(out.contains("self-signed")); assertTrue(out.contains("blade.test, www.blade.test")); assertTrue(out.contains("days left")); assertTrue(out.contains("sha256: ")); assertTrue(out.contains("trust: NOT trusted"), out)
        } finally { server.close(); t.join(2000) }
    }

    @Test fun portsAreCheckedAndPublicHostsAreLimited() {
        val open = ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"))
        thread { try { while (true) open.accept().close() } catch (_: Exception) {} }
        try {
            val r = Network.ports("127.0.0.1", "${open.localPort}")
            assertTrue(r.contains("${open.localPort}/tcp  open"), r)
        } finally { open.close() }
        assertFailsWith<ToolRefusal> { Network.ports("8.8.8.8", "1-6") }
    }

    @Test fun pingReportsTimingAndLoss() {
        val open = ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"))
        thread { try { while (true) open.accept().close() } catch (_: Exception) {} }
        try {
            val r = Network.ping("127.0.0.1", open.localPort, 3)
            assertTrue(r.contains("3 sent, 3 received, 0% loss"), r)
        } finally { open.close() }
    }

    @Test fun wakeOnLanBuildsTheMagicPacketAndStaysOnTheLocalNetwork() {
        var sent: ByteArray? = null
        val msg = Network.wake("00:11:22:33:44:55", "192.168.1.255") { p, _ -> sent = p }
        assertTrue(msg.contains("00:11:22:33:44:55"))
        val p = sent!!; assertEquals(102, p.size); assertTrue(p.take(6).all { it == 0xFF.toByte() }); assertEquals(0x55.toByte(), p[101])
        assertFailsWith<ToolRefusal> { Network.wake("zz", "") { _, _ -> } }
        assertFailsWith<ToolRefusal> { Network.wake("00:11:22:33:44:55", "8.8.8.255") { _, _ -> } }
    }

    @Test fun theDispatcherKnowsOnlyItsOwnTools() {
        assertFailsWith<ToolRefusal> { NativeTools.run("native-nope", "", JSONObject()) }
    }
}
