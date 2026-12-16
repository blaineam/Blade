package com.wemiller.blade.nativetools

/** `blade://tool/<id>` opens that tool's page. Launcher shortcuts use it, and so can other apps and web pages. */
object DeepLinks {
    private val ID = Regex("^[a-z0-9][a-z0-9-]{0,79}$")

    /** The page path ("/native-ocr/") for a tool link, or null for anything else. Only the id is used; nothing else from the link is passed on. */
    fun toolPath(scheme: String?, host: String?, pathSegments: List<String>): String? {
        if (scheme != "blade" || host != "tool" || pathSegments.size != 1) return null
        val id = pathSegments[0]
        return if (ID.matches(id)) "/$id/" else null
    }
}
