package com.wemiller.blade.ui

import android.content.res.AssetManager
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

/** One setting a tool offers; [type] is bool, select, number, int, text, textarea, color or range. */
data class ToolOption(
    val id: String, val label: String, val type: String, val default: Any?, val min: Double?, val max: Double?, val step: Double?,
    val placeholder: String?, val choices: List<Pair<String, String>>,
)

data class ToolInfo(
    val id: String, val name: String, val desc: String, val tags: List<String>, val category: String,
    /** none, text, file or files. */
    val input: String, val accept: String, val folder: Boolean, val pro: Boolean, val options: List<ToolOption>,
    /** Set for the tools that also take a page address, a host or an IP and have the shell fetch it (`src/core/webinput.js`). */
    val web: Boolean = false,
) {
    val needsFiles get() = input == "file" || input == "files"
    val multiple get() = input == "files"
    /**
     * Text and no-input tools run as the person types. File, folder, page and native-only tools wait for Run: a half-typed address must not
     * be contacted, and a native tool never starts by itself (docs/NATIVE.md; the Apple app does the same).
     */
    val runsAsYouType get() = !needsFiles && !folder && !web && !id.startsWith("native-")
}

data class ToolCategory(val id: String, val name: String, val desc: String, val hue: Int)

/** The tool list the build wrote next to the site (`build/native-manifest.mjs`), in the person's language. */
class Catalog(val tools: List<ToolInfo>, val categories: List<ToolCategory>) {
    private val byId = tools.associateBy { it.id }
    fun tool(id: String): ToolInfo? = byId[id]
    fun inCategory(id: String) = tools.filter { it.category == id }.sortedBy { it.name.lowercase() }

    /** Name first, then tags and description; every word must match somewhere. */
    fun search(query: String, limit: Int = 200): List<ToolInfo> {
        val words = query.lowercase().split(' ', '\t').filter { it.isNotBlank() }
        if (words.isEmpty()) return emptyList()
        return tools.mapNotNull { t ->
            val name = t.name.lowercase(); val rest = (t.tags.joinToString(" ") + " " + t.desc).lowercase()
            if (!words.all { it in name || it in rest }) return@mapNotNull null
            val score = words.sumOf { w -> if (name == w) 0 else if (name.startsWith(w)) 1 else if (w in name) 2 else 3 }
            score to t
        }.sortedWith(compareBy({ it.first }, { it.second.name.lowercase() })).take(limit).map { it.second }
    }

    companion object {
        /** The manifest file suffix for a language tag; files exist for the nine languages and fall back to English. */
        fun suffix(locale: Locale): String = when (locale.language) {
            "de", "es", "fr", "it", "ja", "ko" -> ".${locale.language}"
            "pt" -> ".pt-BR"
            "zh" -> ".zh-Hans"
            else -> ""
        }

        /** The website's name for the language the app is shown in. */
        fun webLanguage(locale: Locale): String = suffix(locale).removePrefix(".").ifEmpty { "en" }

        fun load(assets: AssetManager, locale: Locale = Locale.getDefault()): Catalog {
            val suffix = suffix(locale)
            fun read(base: String): String = try { assets.open("web/$base$suffix.json").bufferedReader().use { it.readText() } }
                catch (_: java.io.FileNotFoundException) { assets.open("web/$base.json").bufferedReader().use { it.readText() } }
            return parse(read("tools-manifest"), read("categories"))
        }

        fun parse(toolsJson: String, categoriesJson: String): Catalog {
            val tools = JSONArray(toolsJson).objects().map { o ->
                ToolInfo(
                    o.getString("id"), o.getString("name"), o.optString("desc"), o.optJSONArray("tags")?.strings().orEmpty(),
                    o.optString("category"), o.optString("input", "text"), o.optString("accept"), o.optBoolean("folder"), o.optBoolean("pro"),
                    o.optJSONArray("options")?.objects()?.map(::option).orEmpty(), web = !o.isNull("web"),
                )
            }
            val categories = JSONArray(categoriesJson).objects().map { ToolCategory(it.getString("id"), it.getString("name"), it.optString("desc"), it.optInt("hue", 210)) }
            return Catalog(tools, categories)
        }

        private fun option(o: JSONObject): ToolOption {
            fun num(k: String) = if (o.isNull(k) || !o.has(k)) null else o.optDouble(k)
            val choices = o.optJSONArray("choices")?.let { a ->
                (0 until a.length()).map { i ->
                    val c = a.get(i)
                    if (c is JSONObject) c.optString("value", c.optString("id")) to c.optString("label", c.optString("value")) else c.toString() to c.toString()
                }
            }.orEmpty()
            return ToolOption(o.getString("id"), o.optString("label"), o.optString("type", "text"), if (o.isNull("default")) null else o.opt("default"),
                num("min"), num("max"), num("step"), if (o.isNull("placeholder")) null else o.optString("placeholder"), choices)
        }

        private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }
        private fun JSONArray.strings() = (0 until length()).map { getString(it) }
    }
}
