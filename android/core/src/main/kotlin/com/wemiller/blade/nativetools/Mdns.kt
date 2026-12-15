package com.wemiller.blade.nativetools

/** One device or service found on the local network by Bonjour / mDNS. */
data class FoundService(val name: String, val type: String, val address: String? = null, val port: Int? = null, val txt: Map<String, String> = emptyMap())

/** Browses service types for a number of seconds. The app supplies one built on NsdManager; tests supply a fake. */
fun interface ServiceBrowser { fun browse(types: List<String>, seconds: Int): List<FoundService> }

/** Bonjour service browser. mDNS never leaves the local link, so this only ever sees the person's own network. */
object Mdns {
    val COMMON = listOf("_http._tcp", "_https._tcp", "_ssh._tcp", "_sftp-ssh._tcp", "_smb._tcp", "_afpovertcp._tcp", "_airplay._tcp", "_raop._tcp",
        "_ipp._tcp", "_printer._tcp", "_googlecast._tcp", "_hap._tcp", "_matter._tcp", "_companion-link._tcp", "_workstation._tcp", "_device-info._tcp")

    internal var rate = RateLimiter()
    /** Set by the app (NsdManager). Without one the tool says it is not available. */
    @Volatile var browser: ServiceBrowser? = null

    private val typeRe = Regex("^_[a-z0-9][a-z0-9-]{0,14}\\._(tcp|udp)$")

    fun browse(text: String, secondsOpt: Int): String = rate.run("mdns") {
        val types = types(text)
        val b = browser ?: throw ToolRefusal("Service discovery is not available on this device.")
        val secs = secondsOpt.coerceIn(1, 8)
        format(b.browse(types, secs).take(40), types, secs)
    }

    internal fun types(text: String): List<String> {
        val t = text.trim().lowercase().removeSuffix(".").removeSuffix(".local")
        if (t.isEmpty()) return COMMON
        if (!typeRe.matches(t)) throw ToolRefusal("Enter a service type like _http._tcp, or leave it empty to look for common ones.")
        return listOf(t)
    }

    internal fun format(found: List<FoundService>, types: List<String>, seconds: Int): String {
        val label = if (types.size == 1) types[0] else "${types.size} common service types"
        if (found.isEmpty()) return "Looked for $label for $seconds s: nothing answered. Devices can take a few seconds to announce; try a longer wait, or check that you are on the same network."
        val out = mutableListOf("Looked for $label for $seconds s: ${found.size} found")
        for (f in found.sortedWith(compareBy({ it.type }, { it.name }))) {
            var line = "${f.name}  ${f.type}"
            if (f.address != null) line += "  ${f.address}" + (f.port?.let { ":$it" } ?: "") else if (f.port != null) line += "  port ${f.port}"
            out += line
            val keys = f.txt.keys.sorted().take(12)
            if (keys.isNotEmpty()) out += "    " + keys.joinToString("  ") { "$it=${f.txt.getValue(it).take(80)}" }
        }
        return out.joinToString("\n")
    }
}
