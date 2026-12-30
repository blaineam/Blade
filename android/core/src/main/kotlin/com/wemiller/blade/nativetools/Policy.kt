package com.wemiller.blade.nativetools

import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress

/** A refusal the person should see: bad input or a rule the tools keep (never a crash). */
class ToolRefusal(message: String) : Exception(message)

/**
 * Safety rules shared by the network tools. A tool only ever acts on the host the person typed, never scans beyond the
 * local network by default, and is rate limited so a mistake or a stranger's link cannot turn it into a flood.
 */
object Policy {
    const val MAX_PORTS_PUBLIC = 5
    const val MAX_PORTS_LAN = 64
    const val MAX_PING_COUNT = 10
    const val MAX_BODY_BYTES = 1_000_000
    const val MAX_RESPONSE_BYTES = 1_000_000
    const val MAX_REDIRECTS = 5

    private val label = Regex("^[A-Za-z0-9_]([A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?$")

    /** A DNS name or an IP literal, no scheme, path, port or credentials. Returns it lowercased. */
    fun host(text: String): String {
        val h = text.trim().trimEnd('.').lowercase()
        if (h.isEmpty() || h.length > 253) throw ToolRefusal("Enter a host name or an IP address.")
        if (h.contains(':') || h.all { it.isDigit() || it == '.' }) {
            if (!isIpLiteral(h)) throw ToolRefusal("That is not a valid IP address.")
            return h
        }
        if (!h.split('.').all { label.matches(it) }) throw ToolRefusal("That is not a valid host name.")
        return h
    }

    fun isIpLiteral(h: String): Boolean = when {
        h.contains(':') -> h.all { it.isDigit() || it in 'a'..'f' || it == ':' || it == '.' } && h.count { it == ':' } in 2..7 && parseOrNull(h) != null
        else -> Regex("^(\\d{1,3})(\\.\\d{1,3}){3}$").matches(h) && h.split('.').all { it.toInt() in 0..255 }
    }

    private fun parseOrNull(h: String): InetAddress? = try { InetAddress.getByName(h) } catch (_: java.io.IOException) { null }

    /** Loopback, link-local and private ranges: the person's own network. */
    fun isLocal(a: InetAddress): Boolean = a.isLoopbackAddress || a.isLinkLocalAddress || a.isSiteLocalAddress ||
        (a is Inet6Address && (a.address[0].toInt() and 0xFE) == 0xFC) ||
        (a is Inet4Address && (a.address[0].toInt() and 0xFF) == 100 && (a.address[1].toInt() and 0xC0) == 64)

    /**
     * Everything a page fetch must stay away from: [isLocal] plus "any" (0.0.0.0, ::), multicast, the other addresses that are never public,
     * and IPv6 forms that carry a private IPv4 address inside (mapped, 6to4 and NAT64).
     */
    fun isPrivateNetwork(a: InetAddress): Boolean {
        if (isLocal(a) || a.isAnyLocalAddress || a.isMulticastAddress) return true
        val b = a.address.map { it.toInt() and 0xFF }
        if (b.size == 4) return b[0] == 0 || b[0] >= 240 || (b[0] == 192 && b[1] == 0 && b[2] == 0) || (b[0] == 198 && (b[1] and 0xFE) == 18)
        val inside = when {
            b.take(10).all { it == 0 } && b[10] == 0xFF && b[11] == 0xFF -> 12          // ::ffff:a.b.c.d
            b.take(12).all { it == 0 } -> 12                                             // ::a.b.c.d
            b[0] == 0x20 && b[1] == 0x02 -> 2                                            // 6to4
            b[0] == 0x00 && b[1] == 0x64 && b[2] == 0xFF && b[3] == 0x9B -> 12           // NAT64
            else -> return false
        }
        return isPrivateNetwork(InetAddress.getByAddress(a.address.copyOfRange(inside, inside + 4)))
    }

    /** 1-65535, as a list like `22,80,443` or ranges like `8000-8010`; capped by where the host is. */
    /** `192.168.1.0/24` or a single local address: every host in a local range of at most 256 addresses. */
    fun localRange(text: String): List<InetAddress> {
        val bad = ToolRefusal("Enter a range on your own network, like 192.168.1.0/24.")
        val parts = text.trim().split('/')
        if (parts.size > 2) throw bad
        val bits = if (parts.size == 1) 32 else parts[1].toIntOrNull() ?: throw bad
        val base = parseOrNull(parts[0])?.takeIf { it.address.size == 4 } ?: throw bad
        if (bits !in 24..32 || !isLocal(base) || base.isLoopbackAddress) throw bad
        val n = base.address.fold(0L) { acc, x -> acc shl 8 or (x.toLong() and 255) } and (0xFFFFFFFFL shl (32 - bits)) and 0xFFFFFFFFL
        val count = 1 shl (32 - bits)
        return (0 until count).filter { count <= 2 || (it != 0 && it != count - 1) }.map { i ->
            val v = n + i; InetAddress.getByAddress(byteArrayOf((v shr 24).toByte(), (v shr 16).toByte(), (v shr 8).toByte(), v.toByte()))
        }
    }

    fun ports(text: String, local: Boolean): List<Int> {
        val out = linkedSetOf<Int>()
        for (part in text.split(',', ' ', '\n').map { it.trim() }.filter { it.isNotEmpty() }) {
            val range = part.split('-')
            val lo = range[0].toIntOrNull(); val hi = (if (range.size == 2) range[1].toIntOrNull() else lo)
            if (range.size > 2 || lo == null || hi == null || lo !in 1..65535 || hi !in lo..65535) throw ToolRefusal("Ports are numbers from 1 to 65535, like 22,80,443 or 8000-8010.")
            for (p in lo..hi) { out += p; if (out.size > MAX_PORTS_LAN) throw ToolRefusal("At most $MAX_PORTS_LAN ports per check.") }
        }
        if (out.isEmpty()) throw ToolRefusal("Enter at least one port.")
        if (!local && out.size > MAX_PORTS_PUBLIC) throw ToolRefusal("For a host outside your own network, check at most $MAX_PORTS_PUBLIC ports at a time.")
        return out.toList()
    }
}

/** One run per tool at a time, a short gap between runs, and a cap on parallel connections. */
class RateLimiter(private val minGapMillis: Long = 1_000, private val clock: () -> Long = System::currentTimeMillis) {
    private val last = java.util.concurrent.ConcurrentHashMap<String, Long>()
    private val running = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    fun <T> run(tool: String, block: () -> T): T {
        if (!running.add(tool)) throw ToolRefusal("This tool is already running. Wait for it to finish.")
        try {
            val wait = (last[tool] ?: 0) + minGapMillis - clock()
            if (wait > 0) throw ToolRefusal("Please wait a moment before running this tool again.")
            last[tool] = clock()
            return block()
        } finally { running.remove(tool) }
    }
}
