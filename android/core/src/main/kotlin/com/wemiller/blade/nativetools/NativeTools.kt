package com.wemiller.blade.nativetools

import org.json.JSONObject

/** Entry point for the page's native-only tools: an id, the input text and the options object in, text out. */
object NativeTools {
    /** The shell's page fetch for the web tools (`src/core/webinput.js`); it is not a tool on the list, so nobody opens it by itself. */
    const val FETCH = "native-fetch"

    val IDS = setOf("native-dns-lookup", "native-http-request", "native-tls-inspector", "native-port-check", "native-ping", "native-wake-on-lan", "native-whois", "native-mail-test", "native-lan-scan", "native-mdns", "native-duplicates", "native-bulk-rename", "native-transcode", "native-ocr", "native-upscale", "native-remove-bg", FETCH)

    fun run(tool: String, input: String, opts: JSONObject): String {
        fun s(k: String, d: String = "") = opts.optString(k, d)
        fun i(k: String, d: Int) = if (opts.has(k)) opts.optInt(k, d) else d
        return when (tool) {
            "native-dns-lookup" -> Network.dns(input, s("type", "A"), s("resolver"))
            "native-http-request" -> Network.http(input, s("method", "GET"), s("headers"), s("body"), opts.optBoolean("follow", true))
            FETCH -> Network.fetch(input)
            "native-tls-inspector" -> Network.tls(input, i("port", 443))
            "native-port-check" -> Network.ports(input, s("ports", "80,443"))
            "native-ping" -> Network.ping(input, i("port", 443), i("count", 4))
            "native-wake-on-lan" -> Network.wake(input, s("broadcast"))
            "native-whois" -> Discovery.whois(input)
            "native-mail-test" -> Discovery.mail(input, s("protocol", "smtp"), i("port", 0), s("security", "auto"))
            "native-lan-scan" -> Discovery.lanScan(input, s("ports"))
            "native-mdns" -> Mdns.browse(input, i("seconds", 3))
            "native-duplicates" -> Folders.duplicates(i("min", 1))
            "native-bulk-rename" -> Folders.rename(Folders.RenameRules(s("find"), s("replace"), s("prefix"), s("suffix"), s("case", "none"), opts.optBoolean("number", false), opts.optBoolean("apply", false)))
            "native-transcode" -> Folders.transcode(s("preset", "h264-1080"), opts.optBoolean("overwrite", false))
            "native-ocr" -> Folders.ocr(s("languages"))
            "native-upscale" -> ImageTools.upscale(i("scale", 2), opts.optBoolean("sharpen", true), s("format", "png"), opts.optBoolean("overwrite", false))
            "native-remove-bg" -> ImageTools.removeBackground(opts.optBoolean("overwrite", false))
            else -> throw ToolRefusal("Unknown tool.")
        }
    }
}
