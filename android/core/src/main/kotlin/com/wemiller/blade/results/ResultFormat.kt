package com.wemiller.blade.results

/** One piece of a tool's text result, as a screen draws it. Mirrors BladeKit's ResultBlock on Apple. */
sealed interface ResultBlock {
    data class Title(val text: String) : ResultBlock
    data class Heading(val text: String) : ResultBlock
    data class Finding(val severity: Severity, val text: String) : ResultBlock
    data class Detail(val text: String) : ResultBlock
    data class Bullet(val text: String, val level: Int) : ResultBlock
    data class Row(val cells: List<String>) : ResultBlock
    data class Line(val text: String) : ResultBlock
    data class Code(val text: String) : ResultBlock
    data class Quote(val text: String) : ResultBlock
    data class Numbered(val n: Int, val text: String) : ResultBlock

    enum class Severity { PROBLEM, WARNING, NOTE, PASS }
}

/** Turns a tool's text result into blocks: headings, lists, notes. Data and code (hashes, JSON, CSV) stay one monospaced block. */
object ResultFormat {
    private val dataUri = Regex("""data:([A-Za-z0-9.+/-]+)?(;[A-Za-z0-9=.+-]+)*,[A-Za-z0-9+/=%_-]{40,}""")

    /** A data address becomes a short label; other very long words are cut in the middle. */
    fun tidy(text: String, limit: Int = 64): String {
        val out = dataUri.replace(text) { m ->
            val mime = m.groups[1]?.value ?: "data"
            val kb = maxOf(1, m.value.length * 3 / 4 / 1024)
            "[embedded $mime, about $kb KB]"
        }
        return out.split(" ").joinToString(" ") { word ->
            if (word.length <= limit) word else word.take(limit * 2 / 3) + "…" + word.takeLast(limit / 3 - 1)
        }
    }

    fun looksLikeCode(text: String): Boolean {
        val t = text.trim()
        if (t.isEmpty()) return false
        val lines = t.split("\n")
        if (lines.any { it.startsWith("# ") || it.startsWith("## ") }) return false
        if (t.startsWith("```")) return false
        if (t.first() in "{[<") return true
        if (lines.size == 1 && !t.contains(' ')) return true
        val spaces = t.count { it == ' ' }
        if (t.length > 40 && spaces.toDouble() / t.length < 0.06) return true
        val punct = t.count { it in "{};=<>()[]\\|" }
        if (t.length > 20 && punct.toDouble() / t.length > 0.04) return true
        if (lines.size >= 2) for (sep in listOf(',', '\t')) {
            val counts = lines.take(5).map { l -> l.count { it == sep } }
            val c = counts.first()
            if (c >= 1 && counts.all { it == c }) return true
        }
        return false
    }

    /** Cuts a very long result for the screen; [Clipped.omitted] counts the characters left out (Copy and Share still give everything). */
    data class Clipped(val text: String, val omitted: Int)

    fun clip(text: String, perLine: Int = 400, total: Int = 6000): Clipped {
        var omitted = 0
        var used = 0
        val out = mutableListOf<String>()
        for (line in text.split("\n")) {
            if (used >= total) { omitted += line.length + 1; continue }
            var l = line
            if (l.length > perLine) { omitted += l.length - perLine; l = l.take(perLine) + "…" }
            used += l.length + 1
            out += l
        }
        return Clipped(out.joinToString("\n"), omitted)
    }

    fun blocks(text: String): List<ResultBlock> {
        if (looksLikeCode(text)) return listOf(ResultBlock.Code(text))
        val out = mutableListOf<ResultBlock>()
        var fence: MutableList<String>? = null
        val marks = listOf("✗ " to ResultBlock.Severity.PROBLEM, "! " to ResultBlock.Severity.WARNING, "i " to ResultBlock.Severity.NOTE, "✓ " to ResultBlock.Severity.PASS)
        for (raw in text.split("\n")) {
            if (raw.trim().startsWith("```")) {
                val f = fence
                if (f != null) { out += ResultBlock.Code(f.joinToString("\n")); fence = null } else fence = mutableListOf()
                continue
            }
            fence?.let { it += raw; continue }
            if (raw.isBlank()) continue
            val line = tidy(raw)
            if (line.startsWith("### ")) { out += ResultBlock.Heading(line.drop(4)); continue }
            if (line.startsWith("## ")) { out += ResultBlock.Heading(line.drop(3)); continue }
            if (line.startsWith("# ")) { out += ResultBlock.Title(line.drop(2)); continue }
            val trimmed = line.trim()
            val indent = line.takeWhile { it == ' ' }.length
            if (indent == 0) marks.firstOrNull { trimmed.startsWith(it.first) }?.let { (mark, sev) -> out += ResultBlock.Finding(sev, trimmed.drop(mark.length)); continue }
            if (trimmed.startsWith("- ") || trimmed.startsWith("* ") || trimmed.startsWith("• ")) { out += ResultBlock.Bullet(trimmed.drop(2), if (indent >= 2) 1 else 0); continue }
            if (trimmed.startsWith("> ")) { out += ResultBlock.Quote(trimmed.drop(2)); continue }
            val dot = trimmed.indexOf('.')
            if (dot > 0) {
                val n = trimmed.substring(0, dot).toIntOrNull()
                if (n != null && trimmed.substring(dot + 1).startsWith(" ")) { out += ResultBlock.Numbered(n, trimmed.substring(dot + 2)); continue }
            }
            if (indent >= 2 && out.isNotEmpty()) { out += ResultBlock.Detail(trimmed); continue }
            if (trimmed.contains(" | ")) { out += ResultBlock.Row(trimmed.split(" | ").map { it.trim() }); continue }
            out += ResultBlock.Line(trimmed)
        }
        fence?.let { out += ResultBlock.Code(it.joinToString("\n")) }
        return out
    }
}
