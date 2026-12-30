package com.wemiller.blade.nativetools

import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI
import java.security.KeyStore
import java.security.cert.X509Certificate
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager

/** The network tools, as plain functions from validated input to the text the page shows. Failures are [ToolRefusal]s. */
object Network {
    internal var rate = RateLimiter()

    fun dns(name: String, type: String, resolver: String): String = rate.run("dns") {
        val host = Policy.host(name)
        val t = Dns.TYPES[type.uppercase()] ?: throw ToolRefusal("Choose a record type from the list.")
        val r = Policy.host(resolver.ifBlank { "1.1.1.1" })
        val addr = try { InetAddress.getByName(r) } catch (_: java.io.IOException) { throw ToolRefusal("The resolver could not be found.") }
        val query = if (type.uppercase() == "PTR" && Policy.isIpLiteral(host)) reverseName(InetAddress.getByName(host)) else host
        val a = Dns.query(InetSocketAddress(addr, 53), query, t)
        val rcode = mapOf(0 to "NOERROR", 1 to "FORMERR", 2 to "SERVFAIL", 3 to "NXDOMAIN", 4 to "NOTIMP", 5 to "REFUSED")[a.rcode] ?: "RCODE${a.rcode}"
        buildString {
            appendLine(";; $query $type via ${addr.hostAddress}: $rcode")
            if (a.records.isEmpty()) appendLine(";; no records") else a.records.forEach { appendLine("${it.name}\t${it.ttl}\t${it.type}\t${it.data}") }
        }.trimEnd()
    }

    private fun reverseName(a: InetAddress): String = a.address.let { b ->
        if (b.size == 4) b.reversed().joinToString(".") { (it.toInt() and 0xFF).toString() } + ".in-addr.arpa"
        else b.reversed().joinToString(".") { "%x.%x".format(it.toInt() and 0xF, (it.toInt() shr 4) and 0xF) } + ".ip6.arpa"
    }

    private val METHODS = setOf("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")

    /** An HTTP request with no browser origin rules. Redirects are followed by hand (max 5) so each hop is shown. */
    fun http(url: String, method: String, headers: String, body: String, followRedirects: Boolean): String = rate.run("http") {
        val m = method.uppercase()
        if (m !in METHODS) throw ToolRefusal("Choose an HTTP method from the list.")
        if (body.toByteArray().size > Policy.MAX_BODY_BYTES) throw ToolRefusal("The request body is too large.")
        var current = parseUrl(url); var curMethod = m; var curBody: String? = body.ifEmpty { null }
        val out = StringBuilder(); val started = System.nanoTime()
        for (hop in 0..Policy.MAX_REDIRECTS) {
            val c = URI(current).toURL().openConnection() as HttpURLConnection
            try {
                c.connectTimeout = 10_000; c.readTimeout = 20_000; c.instanceFollowRedirects = false; c.requestMethod = curMethod
                headerLines(headers).forEach { (k, v) -> c.setRequestProperty(k, v) }
                if (curBody != null && curMethod in setOf("POST", "PUT", "PATCH", "DELETE")) { c.doOutput = true; c.outputStream.use { it.write(curBody.toByteArray()) } }
                val code = c.responseCode
                out.appendLine("$curMethod $current -> $code ${c.responseMessage.orEmpty()}")
                val loc = c.getHeaderField("Location")
                if (followRedirects && code in 300..399 && loc != null && hop < Policy.MAX_REDIRECTS) {
                    current = parseUrl(URI(current).resolve(loc).toString()); if (code != 307 && code != 308) { curMethod = "GET"; curBody = null }
                    continue
                }
                val ms = (System.nanoTime() - started) / 1_000_000
                out.appendLine("time: $ms ms")
                c.headerFields.filterKeys { it != null }.forEach { (k, v) -> out.appendLine("$k: ${v.joinToString(", ")}") }
                val stream = if (code in 200..399) c.inputStream else c.errorStream
                val bytes = stream?.use { s -> val buf = java.io.ByteArrayOutputStream(); val chunk = ByteArray(8192); var total = 0
                    while (true) { val n = s.read(chunk); if (n < 0) break; total += n; if (total > Policy.MAX_RESPONSE_BYTES) { buf.write(chunk, 0, n - (total - Policy.MAX_RESPONSE_BYTES)); out.insert(0, "(body cut at ${Policy.MAX_RESPONSE_BYTES} bytes)\n"); break }; buf.write(chunk, 0, n) }
                    buf.toByteArray() } ?: ByteArray(0)
                if (m != "HEAD") { out.appendLine(); out.append(String(bytes, Charsets.UTF_8)) }
                return@run out.toString().trimEnd()
            } catch (e: java.io.IOException) {
                throw ToolRefusal("The request failed: ${e.message ?: e.javaClass.simpleName}")
            } finally { c.disconnect() }
        }
        out.toString().trimEnd()
    }

    private fun parseUrl(u: String): String {
        val uri = try { URI(u.trim()) } catch (_: java.net.URISyntaxException) { throw ToolRefusal("That is not a valid URL.") }
        if (uri.scheme !in setOf("http", "https") || uri.host.isNullOrEmpty() || uri.userInfo != null) throw ToolRefusal("Enter an http or https URL without a user name or password.")
        return uri.toString()
    }

    private fun headerLines(text: String): List<Pair<String, String>> = text.lines().map { it.trim() }.filter { it.isNotEmpty() }.map { l ->
        val i = l.indexOf(':'); if (i <= 0) throw ToolRefusal("Headers go one per line as Name: value.")
        val k = l.substring(0, i).trim(); val v = l.substring(i + 1).trim()
        if (!k.all { it.isLetterOrDigit() || it == '-' } || k.equals("host", true) || k.equals("content-length", true)) throw ToolRefusal("That header cannot be set.")
        k to v
    }

    /**
     * A page for the web tools (SEO audit, accessibility scan, headers, robots.txt, sitemaps), the same call the Apple app answers: follows
     * redirects and returns JSON with the final address, the status, the response headers (one `Name: value` per line) and the body.
     *
     * The page's script asks for this, so it is stricter than the HTTP Request tool: only GET, only http and https, at most
     * [Policy.MAX_REDIRECTS] redirects, at most [Policy.MAX_RESPONSE_BYTES] of body, and never an address inside the person's own network.
     * Every hop is checked, so a public page cannot redirect the app to a router or a computer at home. (A name that changes its address
     * between the check and the connection gains nothing: Android refuses plain http for this app, and over https the certificate must match.)
     */
    fun fetch(url: String, isLocal: (InetAddress) -> Boolean = Policy::isPrivateNetwork): String = rate.run("fetch") {
        var current = parseUrl(url.trim().let { if (it.isNotEmpty() && "://" !in it) "https://$it" else it })
        for (hop in 0..Policy.MAX_REDIRECTS) {
            val target = URI(current)
            val addresses = try { InetAddress.getAllByName(target.host.removeSurrounding("[", "]")) } catch (_: java.io.IOException) { throw ToolRefusal("That host could not be found.") }
            if (addresses.any(isLocal)) throw ToolRefusal("This tool only reads pages on the public internet, not addresses on your own network.")
            val c = target.toURL().openConnection() as HttpURLConnection
            try {
                c.connectTimeout = 10_000; c.readTimeout = 20_000; c.instanceFollowRedirects = false; c.useCaches = false
                c.setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.5")
                c.setRequestProperty("User-Agent", "Blade (+https://wemiller.com/tools/blade/)")
                val code = c.responseCode
                if (code < 0) throw ToolRefusal("The server did not answer with HTTP.")
                val location = c.getHeaderField("Location")
                if (code in 300..399 && location != null) {
                    if (hop == Policy.MAX_REDIRECTS) throw ToolRefusal("The page redirected too many times.")
                    current = parseUrl(try { target.resolve(location.trim()).toString() } catch (_: IllegalArgumentException) { throw ToolRefusal("That is not a valid URL.") })
                    continue
                }
                val headers = c.headerFields.filterKeys { it != null }.map { (k, v) -> "$k: ${v.joinToString(", ")}" }.sorted().joinToString("\n")
                val body = (if (code in 200..399) c.inputStream else c.errorStream)?.use { readCapped(it, Policy.MAX_RESPONSE_BYTES) } ?: ByteArray(0)
                return@run org.json.JSONObject().put("url", current).put("status", code).put("headers", headers).put("body", String(body, Charsets.UTF_8)).toString()
            } catch (e: java.io.IOException) {
                throw ToolRefusal("The request failed: ${e.message ?: e.javaClass.simpleName}")
            } finally { c.disconnect() }
        }
        throw ToolRefusal("The page redirected too many times.")
    }

    /** The first [limit] bytes of a stream; the rest is never read. A server that only drips bytes is given up on after a minute. */
    private fun readCapped(s: java.io.InputStream, limit: Int): ByteArray {
        val out = java.io.ByteArrayOutputStream(); val chunk = ByteArray(8192); val started = System.nanoTime()
        while (out.size() < limit) {
            if (System.nanoTime() - started > 60_000_000_000) throw java.io.IOException("the page took too long")
            val n = s.read(chunk, 0, minOf(chunk.size, limit - out.size())); if (n < 0) break; out.write(chunk, 0, n)
        }
        return out.toByteArray()
    }

    /** Records the chain the server presents and whether the system's trust store accepts it. It never rejects: this tool only inspects. */
    internal class Recording : X509TrustManager {
        private val system = javax.net.ssl.TrustManagerFactory.getInstance(javax.net.ssl.TrustManagerFactory.getDefaultAlgorithm())
            .apply { init(null as KeyStore?) }.trustManagers.filterIsInstance<X509TrustManager>().first()
        @Volatile var chain: List<X509Certificate> = emptyList()
        @Volatile var trust: String = "unknown"
        override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) = throw java.security.cert.CertificateException("client certificates are not supported")
        override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
            this.chain = chain?.toList().orEmpty()
            trust = try { system.checkServerTrusted(chain, authType); "trusted by the system" } catch (e: java.security.cert.CertificateException) { "NOT trusted (${e.message ?: "validation failed"})" }
        }
        override fun getAcceptedIssuers(): Array<X509Certificate> = system.acceptedIssuers
    }

    /** Reads a server's certificate chain. It completes the handshake only to read the chain and sends no data. */
    fun tls(hostText: String, port: Int, now: Long = System.currentTimeMillis()): String = rate.run("tls") {
        val host = Policy.host(hostText)
        if (port !in 1..65535) throw ToolRefusal("Ports are numbers from 1 to 65535.")
        val recorder = Recording()
        val ctx = SSLContext.getInstance("TLS").apply { init(null, arrayOf<TrustManager>(recorder), null) }
        val socket = (ctx.socketFactory.createSocket() as SSLSocket)
        try {
            socket.soTimeout = 10_000
            socket.connect(InetSocketAddress(host, port), 10_000)
            val params = socket.sslParameters; if (!Policy.isIpLiteral(host)) params.serverNames = listOf(javax.net.ssl.SNIHostName(host)); socket.sslParameters = params
            socket.startHandshake()
            val s = socket.session
            val chain = recorder.chain.ifEmpty { s.peerCertificates.filterIsInstance<X509Certificate>() }
            format(host, port, s.protocol, s.cipherSuite, chain, now) + "\n\ntrust: ${recorder.trust}"
        } catch (e: java.io.IOException) {
            throw ToolRefusal("Could not complete a TLS handshake: ${e.message ?: e.javaClass.simpleName}")
        } finally { try { socket.close() } catch (_: java.io.IOException) {} }
    }

    fun format(host: String, port: Int, protocol: String, cipher: String, chain: List<X509Certificate>, now: Long): String = buildString {
        appendLine("$host:$port  $protocol  $cipher")
        chain.forEachIndexed { i, c ->
            val days = Math.floorDiv(c.notAfter.time - now, 86_400_000L)
            appendLine(); appendLine("[${i}] ${c.subjectX500Principal.name}")
            appendLine("  issuer: ${c.issuerX500Principal.name}")
            appendLine("  valid: ${c.notBefore.toInstant()} to ${c.notAfter.toInstant()} (" + (if (days >= 0) "$days days left" else "EXPIRED ${-days} days ago") + ")")
            appendLine("  key: ${c.publicKey.algorithm}; signature: ${c.sigAlgName}")
            val sans = c.subjectAlternativeNames?.mapNotNull { it.getOrNull(1)?.toString() }.orEmpty()
            if (sans.isNotEmpty()) appendLine("  names: ${sans.joinToString(", ")}")
            if (c.subjectX500Principal == c.issuerX500Principal) appendLine("  self-signed")
            appendLine("  sha256: " + java.security.MessageDigest.getInstance("SHA-256").digest(c.encoded).joinToString(":") { "%02X".format(it) })
        }
    }.trimEnd()

    /** A short check of which TCP ports accept a connection on one host. Public hosts get at most 5 ports at a time. */
    fun ports(hostText: String, portText: String): String = rate.run("ports") {
        val host = Policy.host(hostText)
        val addr = resolve(host)
        val list = Policy.ports(portText, Policy.isLocal(addr))
        val pool = java.util.concurrent.Executors.newFixedThreadPool(8)
        try {
            val results = list.map { p -> p to pool.submit<String> { connectTimed(addr, p, 2_000).let { ms -> if (ms >= 0) "open ($ms ms)" else "closed or filtered" } } }
            "${addr.hostAddress}\n" + results.joinToString("\n") { (p, f) -> "$p/tcp  ${f.get()}" }
        } finally { pool.shutdownNow() }
    }

    /** Times TCP connections (no ICMP is available to apps): min, average, max and loss over up to 10 tries. */
    fun ping(hostText: String, port: Int, count: Int): String = rate.run("ping") {
        val host = Policy.host(hostText)
        if (port !in 1..65535) throw ToolRefusal("Ports are numbers from 1 to 65535.")
        val n = count.coerceIn(1, Policy.MAX_PING_COUNT)
        val addr = resolve(host)
        val times = ArrayList<Long>(); val lines = ArrayList<String>()
        repeat(n) { i ->
            val ms = connectTimed(addr, port, 3_000)
            if (ms >= 0) times += ms
            lines += "${i + 1}: " + if (ms >= 0) "$ms ms" else "no answer"
            if (i < n - 1) Thread.sleep(300)
        }
        val stats = if (times.isEmpty()) "no replies" else "min ${times.min()} / avg ${"%.1f".format(times.average())} / max ${times.max()} ms"
        "TCP connect to ${addr.hostAddress}:$port\n" + lines.joinToString("\n") + "\n$n sent, ${times.size} received, ${100 - 100 * times.size / n}% loss; $stats"
    }

    private fun resolve(host: String): InetAddress = try { InetAddress.getByName(host) } catch (_: java.io.IOException) { throw ToolRefusal("That host could not be found.") }

    private fun connectTimed(addr: InetAddress, port: Int, timeout: Int): Long {
        val t0 = System.nanoTime()
        return try { Socket().use { it.connect(InetSocketAddress(addr, port), timeout) }; (System.nanoTime() - t0) / 1_000_000 } catch (_: java.io.IOException) { -1 }
    }

    /** Wakes a computer on the local network with a magic packet to the broadcast address. */
    fun wake(mac: String, broadcast: String, send: (ByteArray, InetAddress) -> Unit = ::sendMagic): String = rate.run("wake") {
        val hex = mac.filter { it.isLetterOrDigit() }.lowercase()
        if (hex.length != 12 || !hex.all { it in '0'..'9' || it in 'a'..'f' }) throw ToolRefusal("Enter the MAC address like 00:11:22:33:44:55.")
        val target = resolve(Policy.host(broadcast.ifBlank { "255.255.255.255" }))
        if (target.hostAddress != "255.255.255.255" && !Policy.isLocal(target)) throw ToolRefusal("Wake-on-LAN only works on your own network.")
        val m = ByteArray(6) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
        val packet = ByteArray(102) { if (it < 6) 0xFF.toByte() else m[(it - 6) % 6] }
        send(packet, target)
        "Magic packet for ${hex.chunked(2).joinToString(":")} sent to ${target.hostAddress}. A computer that supports Wake-on-LAN should start within a few seconds."
    }

    private fun sendMagic(packet: ByteArray, to: InetAddress) {
        java.net.DatagramSocket().use { s -> s.broadcast = true; s.send(java.net.DatagramPacket(packet, packet.size, to, 9)) }
    }
}
