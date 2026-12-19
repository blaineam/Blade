package com.wemiller.blade

import android.content.res.AssetManager
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import com.wemiller.blade.bundle.SiteFiles
import com.wemiller.blade.bundle.WebBundleResolver
import java.io.ByteArrayInputStream
import java.io.FileNotFoundException
import java.util.concurrent.ConcurrentHashMap

/** The bundled site in the APK's assets under `web/`. */
class AssetSiteFiles(private val assets: AssetManager) : SiteFiles {
    private val files = ConcurrentHashMap<String, Boolean>()
    private val dirs = ConcurrentHashMap<String, Boolean>()

    override fun isFile(path: String): Boolean = files.getOrPut(path) {
        try { assets.open("web/$path").close(); true } catch (_: FileNotFoundException) { false }
    }

    override fun isDirectory(path: String): Boolean = dirs.getOrPut(path) { !assets.list("web/$path").isNullOrEmpty() }
}

/** Serves every request on the app's own origin from the assets. */
class SitePathHandler(private val assets: AssetManager) : WebViewAssetLoader.PathHandler {
    private val resolver = WebBundleResolver(AssetSiteFiles(assets))

    override fun handle(path: String): WebResourceResponse? {
        val resolved = resolver.resolve("/$path") ?: return null
        val raw = assets.open("web/${resolved.path}")
        val body = if (resolved.language != null && resolved.mimeType == "text/html") {
            val html = raw.use { String(it.readBytes(), Charsets.UTF_8) }
            ByteArrayInputStream(WebBundleResolver.withLanguage(html, resolved.language).toByteArray(Charsets.UTF_8))
        } else raw
        val reason = if (resolved.status == 200) "OK" else "Not Found"
        return WebResourceResponse(resolved.mimeType, resolved.encoding, resolved.status, reason, mapOf("Cache-Control" to "no-store"), body)
    }
}
