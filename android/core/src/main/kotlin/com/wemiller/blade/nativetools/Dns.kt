package com.wemiller.blade.nativetools

import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.nio.ByteBuffer

/** A small DNS-over-UDP client (RFC 1035) so a tool can ask for any record type from a chosen resolver. */
object Dns {
    val TYPES = mapOf("A" to 1, "NS" to 2, "CNAME" to 5, "SOA" to 6, "PTR" to 12, "MX" to 15, "TXT" to 16, "AAAA" to 28, "SRV" to 33, "CAA" to 257)
    private val NAMES = TYPES.entries.associate { it.value to it.key }

    fun encodeQuery(id: Int, name: String, type: Int): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        out.write(byteArrayOf((id shr 8).toByte(), id.toByte(), 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0))
        for (l in name.trimEnd('.').split('.')) { val b = l.toByteArray(Charsets.US_ASCII); require(b.size in 1..63); out.write(b.size); out.write(b) }
        out.write(0); out.write(byteArrayOf((type shr 8).toByte(), type.toByte(), 0, 1))
        return out.toByteArray()
    }

    data class Record(val name: String, val type: String, val ttl: Long, val data: String)
    data class Answer(val rcode: Int, val records: List<Record>, val truncated: Boolean)

    fun decode(packet: ByteArray, length: Int = packet.size): Answer {
        val b = ByteBuffer.wrap(packet, 0, length)
        if (length < 12) throw ToolRefusal("The resolver sent a malformed answer.")
        b.position(2)
        val flags = b.short.toInt() and 0xFFFF
        val qd = b.short.toInt() and 0xFFFF; val an = b.short.toInt() and 0xFFFF
        b.position(12)
        repeat(qd) { readName(packet, b); b.position(b.position() + 4) }
        val records = ArrayList<Record>()
        repeat(an) {
            val name = readName(packet, b)
            val type = b.short.toInt() and 0xFFFF; b.position(b.position() + 2)
            val ttl = b.int.toLong() and 0xFFFFFFFFL
            val len = b.short.toInt() and 0xFFFF
            val start = b.position()
            if (start + len > length) throw ToolRefusal("The resolver sent a malformed answer.")
            records += Record(name, NAMES[type] ?: "TYPE$type", ttl, rdata(packet, type, start, len))
            b.position(start + len)
        }
        return Answer(flags and 0xF, records, flags and 0x200 != 0)
    }

    private fun rdata(p: ByteArray, type: Int, start: Int, len: Int): String {
        val b = ByteBuffer.wrap(p); b.position(start)
        return when (type) {
            1, 28 -> InetAddress.getByAddress(p.copyOfRange(start, start + len)).hostAddress!!
            2, 5, 12 -> readName(p, b)
            15 -> { val pref = b.short.toInt() and 0xFFFF; "$pref ${readName(p, b)}" }
            16 -> { val sb = StringBuilder(); var i = start; while (i < start + len) { val n = p[i].toInt() and 0xFF; if (sb.isNotEmpty()) sb.append(' '); sb.append('"').append(String(p, i + 1, n, Charsets.UTF_8)).append('"'); i += n + 1 }; sb.toString() }
            6 -> { val m = readName(p, b); val r = readName(p, b); "$m $r ${b.int.toLong() and 0xFFFFFFFFL} ${b.int} ${b.int} ${b.int} ${b.int.toLong() and 0xFFFFFFFFL}" }
            33 -> { val pr = b.short.toInt() and 0xFFFF; val w = b.short.toInt() and 0xFFFF; val po = b.short.toInt() and 0xFFFF; "$pr $w $po ${readName(p, b)}" }
            257 -> { val fl = p[start].toInt() and 0xFF; val tl = p[start + 1].toInt() and 0xFF; "$fl ${String(p, start + 2, tl, Charsets.US_ASCII)} \"${String(p, start + 2 + tl, len - 2 - tl, Charsets.UTF_8)}\"" }
            else -> p.copyOfRange(start, start + len).joinToString("") { "%02x".format(it) }
        }
    }

    private fun readName(p: ByteArray, b: ByteBuffer): String {
        val labels = ArrayList<String>(); var pos = b.position(); var jumped = false; var hops = 0
        while (true) {
            if (pos >= p.size || ++hops > 64) throw ToolRefusal("The resolver sent a malformed answer.")
            val n = p[pos].toInt() and 0xFF
            when {
                n == 0 -> { if (!jumped) b.position(pos + 1); break }
                n and 0xC0 == 0xC0 -> { if (!jumped) b.position(pos + 2); pos = ((n and 0x3F) shl 8) or (p[pos + 1].toInt() and 0xFF); jumped = true }
                else -> { if (pos + 1 + n > p.size) throw ToolRefusal("The resolver sent a malformed answer."); labels += String(p, pos + 1, n, Charsets.US_ASCII); pos += 1 + n }
            }
        }
        return labels.joinToString(".").ifEmpty { "." }
    }

    /** Asks [resolver] over UDP, falling back to TCP when the answer is truncated. */
    fun query(resolver: InetSocketAddress, name: String, type: Int, timeoutMillis: Int = 4_000): Answer {
        val id = java.security.SecureRandom().nextInt(0x10000)
        val q = encodeQuery(id, name, type)
        DatagramSocket().use { s ->
            s.soTimeout = timeoutMillis
            s.send(DatagramPacket(q, q.size, resolver))
            val buf = ByteArray(4096); val pkt = DatagramPacket(buf, buf.size)
            try { s.receive(pkt) } catch (_: java.net.SocketTimeoutException) { throw ToolRefusal("The resolver did not answer in time.") }
            if (((buf[0].toInt() and 0xFF) shl 8 or (buf[1].toInt() and 0xFF)) != id) throw ToolRefusal("The resolver sent an answer to a different question.")
            val a = decode(buf, pkt.length)
            return if (a.truncated) queryTcp(resolver, q, id, timeoutMillis) else a
        }
    }

    private fun queryTcp(resolver: InetSocketAddress, q: ByteArray, id: Int, timeoutMillis: Int): Answer =
        java.net.Socket().use { s ->
            s.soTimeout = timeoutMillis; s.connect(resolver, timeoutMillis)
            val o = s.getOutputStream(); o.write(byteArrayOf((q.size shr 8).toByte(), q.size.toByte())); o.write(q); o.flush()
            val i = java.io.DataInputStream(s.getInputStream()); val n = i.readUnsignedShort()
            if (n !in 12..65535) throw ToolRefusal("The resolver sent a malformed answer.")
            val buf = ByteArray(n); i.readFully(buf)
            if (((buf[0].toInt() and 0xFF) shl 8 or (buf[1].toInt() and 0xFF)) != id) throw ToolRefusal("The resolver sent an answer to a different question.")
            decode(buf)
        }
}
