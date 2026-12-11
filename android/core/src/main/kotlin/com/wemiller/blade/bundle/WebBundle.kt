package com.wemiller.blade.bundle

/** Where the bundled site's files come from. The app uses the APK's assets; tests use a map. */
interface SiteFiles {
    fun isFile(path: String): Boolean
    fun isDirectory(path: String): Boolean
}

/** What a request resolves to. [path] is relative to the site root, e.g. `slugify/index.html`. */
data class Resolved(val path: String, val status: Int, val mimeType: String, val encoding: String?, val language: String? = null)

object MimeTypes {
    private val table = mapOf(
        "html" to "text/html", "htm" to "text/html", "js" to "text/javascript", "mjs" to "text/javascript",
        "css" to "text/css", "json" to "application/json", "webmanifest" to "application/manifest+json",
        "wasm" to "application/wasm", "svg" to "image/svg+xml", "png" to "image/png", "jpg" to "image/jpeg",
        "jpeg" to "image/jpeg", "gif" to "image/gif", "webp" to "image/webp", "avif" to "image/avif",
        "ico" to "image/x-icon", "txt" to "text/plain", "xml" to "application/xml", "woff" to "font/woff",
        "woff2" to "font/woff2", "ttf" to "font/ttf", "otf" to "font/otf", "map" to "application/json",
    )

    fun typeFor(ext: String): String = table[ext.lowercase()] ?: "application/octet-stream"

    fun isTextual(type: String): Boolean = type.startsWith("text/") || type == "application/json" ||
        type == "application/manifest+json" || type == "image/svg+xml" || type == "application/xml"
}

/**
 * Maps request paths to files in the bundled site. Directories serve their `index.html`; `/<lang>/…` URLs with no
 * file of their own are answered with the English page (the site renders the language from the URL), so the app
 * carries no per-language copies; unknown paths answer with the site's `404.html` and status 404. Nothing outside
 * the site is ever served.
 */
class WebBundleResolver(private val files: SiteFiles, private val languages: Set<String> = SITE_LANGUAGES) {
    fun resolve(urlPath: String): Resolved? {
        lookup(urlPath)?.let { return found(it, 200, null) }
        val parts = segments(urlPath) ?: return notFound(null)
        val code = parts.firstOrNull()
        if (code != null && code in languages) {
            val rest = "/" + parts.drop(1).joinToString("/")
            lookup(rest)?.takeIf { it.endsWith(".html") }?.let { return found(it, 200, code) }
            return notFound(code)
        }
        return notFound(null)
    }

    private fun notFound(language: String?): Resolved? = lookup("/404.html")?.let { found(it, 404, language) }

    private fun found(path: String, status: Int, language: String?): Resolved {
        val ext = path.substringAfterLast('.', "")
        val type = MimeTypes.typeFor(ext)
        return Resolved(path, status, type, if (MimeTypes.isTextual(type)) "utf-8" else null, language)
    }

    private fun segments(urlPath: String): List<String>? {
        if (urlPath.contains('\u0000')) return null
        val parts = urlPath.split('/').filter { it.isNotEmpty() }
        if (parts.any { it == ".." || it == "." || it.contains('\\') }) return null
        return parts
    }

    private fun lookup(urlPath: String): String? {
        val parts = segments(urlPath) ?: return null
        val path = parts.joinToString("/")
        return when {
            path.isEmpty() -> "index.html".takeIf { files.isFile(it) }
            files.isFile(path) -> path
            files.isDirectory(path) -> "$path/index.html".takeIf { files.isFile(it) }
            else -> null
        }
    }

    companion object {
        val SITE_LANGUAGES = setOf("zh-Hans", "ja", "de", "fr", "es", "ko", "pt-BR", "it")

        /** The HTML with `<html lang="en">` set to the requested language, so the first paint has the right one. */
        fun withLanguage(html: String, language: String?): String =
            if (language == null) html else html.replaceFirst("<html lang=\"en\"", "<html lang=\"$language\"")
    }
}
