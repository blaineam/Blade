package com.wemiller.blade.nativetools

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.IOException
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.net.URI
import java.security.cert.X509Certificate
import javax.net.ssl.SNIHostName
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.TrustManager

/** Registration lookup, mail server checks and a local network sweep. Same rules as [Network]: validated input, one run at a time, capped output. */
object Discovery {
    internal var rate = RateLimiter()
    /** The RDAP bootstrap service that redirects each query to the right registry. Replaced by a local server in tests. */
    internal var rdapBase = "https://rdap.org"

    // MARK: Registration data (RDAP, the successor to WHOIS)

    fun whois(query: String): String = rate.run("whois") {
        val q = Policy.host(query)
        val path = if (Policy.isIpLiteral(q)) "ip/$q" else "domain/$q"
        val c = URI("$rdapBase/$path").toURL().openConnection() as HttpURLConnection
        val body = try {
            c.connectTimeout = 10_000; c.readTimeout = 20_000; c.setRequestProperty("Accept", "application/rdap+json, application/json")
            val code = c.responseCode
            if (code == 404) throw ToolRefusal("No registration record was found for $q.")
            if (code !in 200..299) throw ToolRefusal("The registration service answered $code.")
            c.inputStream.use { it.readNBytes(Policy.MAX_RESPONSE_BYTES).toString(Charsets.UTF_8) }
        } catch (e: IOException) { throw ToolRefusal("The registration lookup failed: ${e.message ?: e.javaClass.simpleName}") } finally { c.disconnect() }
        formatRdap(body)
    }

    internal fun formatRdap(body: String): String {
        val j = try { JSONObject(body) } catch (_: org.json.JSONException) { throw ToolRefusal("The registration service sent an answer that is not RDAP.") }
        val out = ArrayList<String>()
        fun add(k: String, v: String?) { if (!v.isNullOrBlank()) out += "$k: $v" }
        add("name", j.optString("ldhName").ifEmpty { j.optString("name") })
        add("handle", j.optString("handle"))
        if (j.has("startAddress")) add("range", "${j.optString("startAddress")} - ${j.optString("endAddress")}")
        add("type", j.optString("type")); add("country", j.optString("country"))
        add("status", j.optJSONArray("status")?.strings()?.joinToString(", "))
        j.optJSONArray("events")?.objects()?.forEach { e ->
            val label = when (e.optString("eventAction")) { "registration" -> "registered"; "expiration" -> "expires"; "last changed" -> "changed"; "transfer" -> "transferred"; else -> null }
            if (label != null) add(label, e.optString("eventDate"))
        }
        add("nameservers", j.optJSONArray("nameservers")?.objects()?.map { it.optString("ldhName").lowercase() }?.filter { it.isNotEmpty() }?.joinToString(", "))
        j.optJSONArray("entities")?.objects()?.forEach { e ->
            val role = e.optJSONArray("roles")?.strings()?.firstOrNull() ?: return@forEach
            if (role in setOf("registrar", "registrant", "abuse", "technical", "administrative")) add(role, vcardField(e.optJSONArray("vcardArray"), "fn") ?: e.optString("handle"))
        }
        if (j.has("secureDNS")) add("dnssec", if (j.optJSONObject("secureDNS")?.optBoolean("delegationSigned") == true) "signed" else "unsigned")
        add("whois server", j.optString("port43"))
        if (out.isEmpty()) throw ToolRefusal("The registration service sent no usable data.")
        return out.joinToString("\n")
    }

    private fun vcardField(vcard: JSONArray?, field: String): String? {
        val rows = vcard?.optJSONArray(1) ?: return null
        for (i in 0 until rows.length()) { val r = rows.optJSONArray(i) ?: continue; if (r.optString(0) == field) return r.optString(3).ifEmpty { null } }
        return null
    }
    private fun JSONArray.strings() = (0 until length()).map { optString(it) }
    private fun JSONArray.objects() = (0 until length()).mapNotNull { optJSONObject(it) }

    // MARK: Mail server check (SMTP, IMAP, POP3): greeting, capabilities, STARTTLS and certificate. Never logs in, never sends mail.

    private val DEFAULT_PORTS = mapOf("smtp" to (587 to 465), "imap" to (143 to 993), "pop3" to (110 to 995))

    fun mail(hostText: String, protocol: String, portOpt: Int, security: String): String = rate.run("mail") {
        val host = Policy.host(hostText)
        val proto = protocol.lowercase()
        val (plain, implicit) = DEFAULT_PORTS[proto] ?: throw ToolRefusal("Choose SMTP, IMAP or POP3.")
        val sec = security.lowercase().ifEmpty { "auto" }
        if (sec !in setOf("auto", "tls", "starttls", "none")) throw ToolRefusal("Choose a connection security from the list.")
        val port = if (portOpt > 0) portOpt else if (sec == "tls") implicit else plain
        if (port !in 1..65535) throw ToolRefusal("Ports are numbers from 1 to 65535.")
        val tlsFirst = sec == "tls" || (sec == "auto" && port == implicit)
        val recorder = Network.Recording()
        val out = ArrayList<String>()
        var socket = Socket()
        try {
            socket.soTimeout = 10_000
            socket.connect(InetSocketAddress(host, port), 10_000)
            if (tlsFirst) socket = wrap(socket, host, port, recorder)
            var io = LineIo(socket, proto)
            out += "$host:$port  ${proto.uppercase()}  " + if (tlsFirst) "TLS from the first byte" else "plain connection"
            out += "greeting: ${io.reply().first().trim()}"
            var caps = capabilities(proto, io, out, "capabilities")
            val offers = caps.any { it.equals("STARTTLS", true) || it.equals("STLS", true) }
            if (!tlsFirst && sec != "none") {
                if (offers) {
                    io.send(when (proto) { "smtp" -> "STARTTLS"; "imap" -> "a9 STARTTLS"; else -> "STLS" })
                    val answer = io.reply(if (proto == "imap") "a9" else null).last()
                    if (!isReady(proto, answer)) out += "STARTTLS refused: ${answer.trim()}"
                    else {
                        socket = wrap(socket, host, port, recorder); io = LineIo(socket, proto)
                        out += "upgraded to TLS with STARTTLS"
                        caps = capabilities(proto, io, out, "capabilities after TLS")
                    }
                } else if (sec == "starttls") out += "STARTTLS is NOT offered by this server"
                else out += "STARTTLS is not offered: this connection stays unencrypted"
            }
            val auth = caps.filter { it.startsWith("AUTH", true) || it.startsWith("SASL", true) }
            if (auth.isNotEmpty()) out += "login methods: " + auth.joinToString(" ")
            if (socket is SSLSocket) {
                val s = socket.session
                val chain = recorder.chain.ifEmpty { s.peerCertificates.filterIsInstance<X509Certificate>() }
                out += ""; out += Network.format(host, port, s.protocol, s.cipherSuite, chain.take(1), System.currentTimeMillis())
                out += ""; out += "trust: ${recorder.trust}"
            }
            try { io.send(if (proto == "imap") "a99 LOGOUT" else "QUIT") } catch (_: IOException) {}
        } catch (e: IOException) {
            throw ToolRefusal("The mail server check failed: ${e.message ?: e.javaClass.simpleName}")
        } finally { try { socket.close() } catch (_: IOException) {} }
        out.joinToString("\n")
    }

    private fun isReady(proto: String, line: String) = when (proto) { "smtp" -> line.startsWith("220"); "imap" -> line.contains(" OK", true); else -> line.startsWith("+OK") }

    private fun capabilities(proto: String, io: LineIo, out: MutableList<String>, label: String): List<String> {
        val lines: List<String> = when (proto) {
            "smtp" -> { io.send("EHLO blade.invalid"); io.reply().map { it.drop(4).trim() }.drop(1) }
            "imap" -> { io.send("a1 CAPABILITY"); io.reply("a1").filter { it.startsWith("* CAPABILITY", true) }.flatMap { it.drop(12).trim().split(' ') }.filter { it.isNotEmpty() } }
            else -> { io.send("CAPA"); io.reply(multiline = true).drop(1).map { it.trim() }.filter { it != "." } }
        }
        out += "$label: " + lines.joinToString(", ").ifEmpty { "none listed" }
        return lines
    }

    private fun wrap(plain: Socket, host: String, port: Int, recorder: Network.Recording): SSLSocket {
        val ctx = SSLContext.getInstance("TLS").apply { init(null, arrayOf<TrustManager>(recorder), null) }
        val s = ctx.socketFactory.createSocket(plain, host, port, true) as SSLSocket
        s.soTimeout = 10_000
        if (!Policy.isIpLiteral(host)) s.sslParameters = s.sslParameters.apply { serverNames = listOf(SNIHostName(host)) }
        s.startHandshake()
        return s
    }

    private class LineIo(private val socket: Socket, private val proto: String) {
        private val reader = BufferedReader(InputStreamReader(socket.getInputStream(), Charsets.ISO_8859_1))
        fun send(line: String) { socket.getOutputStream().apply { write("$line\r\n".toByteArray()); flush() } }

        /** One complete reply: SMTP `250-` continuation lines, IMAP up to the tagged answer (or the first line when untagged), POP3 one line or, for CAPA, up to the lone dot. */
        fun reply(tag: String? = null, multiline: Boolean = false): List<String> {
            val lines = ArrayList<String>()
            while (lines.size < 60) {
                val l = reader.readLine() ?: throw IOException("The server closed the connection.")
                lines += l.take(300)
                when (proto) {
                    "smtp" -> if (l.length < 4 || l[3] != '-') return lines
                    "imap" -> if (if (tag == null) l.startsWith("* ") else l.startsWith("$tag ")) return lines
                    else -> if (!multiline || !lines.first().startsWith("+OK") || l == ".") return lines
                }
            }
            return lines
        }
    }

    // MARK: Local network sweep: which addresses on the person's own network answer on a few TCP ports

    fun lanScan(rangeText: String, portText: String, interfaces: () -> List<String> = ::ownSubnets): String = rate.run("lan") {
        val range = rangeText.trim().ifEmpty { interfaces().firstOrNull() ?: throw ToolRefusal("This device is not on a local network.") }
        val addresses = Policy.localRange(range)
        val ports = Policy.ports(portText.ifBlank { "22,80,443,445" }, local = true).take(16)
        val pool = java.util.concurrent.Executors.newFixedThreadPool(48)
        try {
            val futures = addresses.map { a -> a to pool.submit<List<Int>> { ports.filter { p -> openQuick(a, p, 400) } } }
            val found = futures.mapNotNull { (a, f) -> f.get().takeIf { it.isNotEmpty() }?.let { a to it } }
            val head = "scanned ${addresses.size} addresses ($range) on ports ${ports.joinToString(",")}: ${found.size} answered"
            (listOf(head) + found.map { (a, p) -> "${a.hostAddress}  open: ${p.joinToString(", ")}" }).joinToString("\n")
        } finally { pool.shutdownNow() }
    }

    private fun openQuick(a: InetAddress, port: Int, timeout: Int) = try { Socket().use { it.connect(InetSocketAddress(a, port), timeout) }; true } catch (_: IOException) { false }

    /** The device's own IPv4 networks as CIDR strings (private ranges only, never wider than a /24). */
    fun ownSubnets(): List<String> = try {
        NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp && !it.isLoopback }.flatMap { ni ->
            ni.interfaceAddresses.filter { it.address.address.size == 4 && Policy.isLocal(it.address) }.map { ia ->
                val b = ia.address.address; "${b[0].toInt() and 255}.${b[1].toInt() and 255}.${b[2].toInt() and 255}.0/${maxOf(ia.networkPrefixLength.toInt(), 24)}"
            }
        }
    } catch (_: java.net.SocketException) { emptyList() }
}
