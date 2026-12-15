package com.wemiller.blade.nativetools

import java.io.File
import java.io.InputStream
import java.security.MessageDigest

/** A file inside a folder the person picked. `handle` is whatever the source needs to open it again. */
data class FolderFile(val path: String, val size: Long, val handle: Any? = null)

/** A folder the person chose. The app supplies one over the Storage Access Framework; tests and desktop use `DirSource`. */
interface FolderSource {
    val name: String
    fun files(): Sequence<FolderFile>
    fun open(file: FolderFile): InputStream
    /** Gives a file a new name inside its own folder. Returns false if it could not. Sources that cannot rename leave this as is. */
    fun rename(file: FolderFile, newName: String): Boolean = false
}

/** Shows the system folder picker. Returns null when the person cancels. */
fun interface FolderPicker { fun pick(): FolderSource? }

/** A plain directory on disk. Hidden files and symbolic links are skipped. */
class DirSource(private val root: File) : FolderSource {
    override val name: String get() = root.name
    override fun files(): Sequence<FolderFile> = root.walkTopDown()
        .onEnter { it == root || !it.name.startsWith(".") }
        .filter { it.isFile && !it.name.startsWith(".") && !java.nio.file.Files.isSymbolicLink(it.toPath()) }
        .map { FolderFile(it.relativeTo(root).path.replace(File.separatorChar, '/'), it.length(), it) }
    override fun open(file: FolderFile): InputStream = (file.handle as File).inputStream()
    override fun rename(file: FolderFile, newName: String): Boolean {
        val from = file.handle as File; val to = File(from.parentFile, newName)
        if (from.name.equals(newName, ignoreCase = true) && from.name != newName) {   // a case-only change goes through a temporary name
            val tmp = File(from.parentFile, ".blade-" + java.util.UUID.randomUUID())
            return from.renameTo(tmp) && tmp.renameTo(to)
        }
        return !to.exists() && from.renameTo(to)
    }
}

/** Tools that work on a folder the person picks. They read the folder and report; nothing here changes or deletes a file. */
object Folders {
    internal var rate = RateLimiter()
    /** Set by the app. Without one the tools say they are not available. */
    @Volatile var picker: FolderPicker? = null

    fun duplicates(minKb: Int): String = rate.run("folder") {
        val p = picker ?: throw ToolRefusal("Choosing a folder is not available on this device.")
        val source = p.pick() ?: throw ToolRefusal("No folder was chosen.")
        findDuplicates(source, minKb.coerceAtLeast(0) * 1024L, 250_000, 300_000)
    }

    internal fun findDuplicates(source: FolderSource, minBytes: Long, maxFiles: Int, maxMillis: Long, now: () -> Long = System::currentTimeMillis): String {
        val start = now()
        val bySize = HashMap<Long, MutableList<FolderFile>>()
        var seen = 0; var total = 0L; var truncated = false
        for (f in source.files()) {
            if (seen >= maxFiles || now() - start > maxMillis) { truncated = true; break }
            seen++; total += f.size
            if (f.size > 0 && f.size >= minBytes) bySize.getOrPut(f.size) { mutableListOf() }.add(f)
        }
        class Group(val size: Long, val paths: List<String>)
        val groups = mutableListOf<Group>()
        outer@ for ((size, files) in bySize) {
            if (files.size < 2) continue
            if (now() - start > maxMillis) { truncated = true; break@outer }
            // Cheap check first: the first 64 KB. Only files that still match are read in full.
            val byHead = files.groupBy { hash(source, it, 65_536) }.filterKeys { it != null }
            for ((_, same) in byHead) {
                if (same.size < 2) continue
                val byFull = same.groupBy { hash(source, it, Long.MAX_VALUE) }.filterKeys { it != null }
                for ((_, dup) in byFull) if (dup.size > 1) groups += Group(size, dup.map { it.path }.sorted())
            }
        }
        groups.sortWith(compareByDescending<Group> { it.size * (it.paths.size - 1) }.thenBy { it.paths[0] })
        val reclaim = groups.sumOf { it.size * (it.paths.size - 1) }
        val out = mutableListOf("Looked at $seen files (${bytes(total)}) in ${source.name}: ${groups.size} sets of identical files, ${bytes(reclaim)} could be freed by keeping one of each.")
        if (truncated) out += "The folder was too big to finish, so this is a partial answer."
        groups.take(200).forEachIndexed { i, g ->
            out += ""; out += "${i + 1}. ${g.paths.size} copies, ${bytes(g.size)} each"
            out += g.paths.take(20).map { "   $it" }
            if (g.paths.size > 20) out += "   and ${g.paths.size - 20} more"
        }
        if (groups.size > 200) { out += ""; out += "Showing the 200 largest of ${groups.size} sets." }
        out += ""; out += "Nothing was changed or deleted."
        return out.joinToString("\n")
    }

    // Bulk rename

    data class RenameRules(val find: String = "", val replace: String = "", val prefix: String = "", val suffix: String = "", val caseMode: String = "none", val number: Boolean = false, val apply: Boolean = false) {
        val isEmpty get() = find.isEmpty() && prefix.isEmpty() && suffix.isEmpty() && caseMode == "none" && !number
    }
    class RenamePlan(val moves: List<Pair<String, String>>, val skipped: List<Pair<String, String>>)
    internal const val MAX_RENAME = 5_000

    fun rename(rules: RenameRules): String = rate.run("folder") {
        if (rules.isEmpty) throw ToolRefusal("Choose at least one change: text to find, a prefix or suffix, numbering or a case change.")
        val p = picker ?: throw ToolRefusal("Choosing a folder is not available on this device.")
        val source = p.pick() ?: throw ToolRefusal("No folder was chosen.")
        renameFiles(source, rules)
    }

    /** Pure planning step: which files get which names, and which are skipped and why. Paths are relative to the folder. */
    internal fun planRename(paths: List<String>, rules: RenameRules): RenamePlan {
        val moves = mutableListOf<Pair<String, String>>(); val skipped = mutableListOf<Pair<String, String>>()
        val sorted = paths.sorted()
        val taken = sorted.map { it.lowercase() }.toSet()
        val counters = HashMap<String, Int>(); val targets = HashSet<String>()
        val perFolder = sorted.groupingBy { it.substringBeforeLast('/', "") }.eachCount()
        for (p in sorted) {
            val dir = p.substringBeforeLast('/', ""); val file = p.substringAfterLast('/')
            val dot = file.lastIndexOf('.')
            val ext = if (dot > 0) file.substring(dot + 1) else ""
            var stem = if (dot > 0) file.substring(0, dot) else file
            if (rules.find.isNotEmpty()) stem = stem.replace(rules.find, rules.replace)
            stem = when (rules.caseMode) { "lower" -> stem.lowercase(); "upper" -> stem.uppercase(); else -> stem }
            var numberText = ""
            if (rules.number) {
                val n = (counters[dir] ?: 0) + 1; counters[dir] = n
                numberText = n.toString().padStart(maxOf(3, (perFolder[dir] ?: 1).toString().length), '0') + "-"
            }
            val newFile = rules.prefix + numberText + stem + rules.suffix + (if (ext.isEmpty()) "" else ".$ext")
            if (newFile == file) continue
            if (newFile.isEmpty() || newFile == "." || newFile == ".." || '/' in newFile || ':' in newFile || newFile.toByteArray().size > 255) { skipped += p to "the new name is not allowed"; continue }
            val to = if (dir.isEmpty()) newFile else "$dir/$newFile"
            val caseOnly = to.lowercase() == p.lowercase()
            if (!caseOnly && to.lowercase() in taken) { skipped += p to "a file named $newFile already exists"; continue }
            if (!targets.add(to.lowercase())) { skipped += p to "another file would get the same name"; continue }
            moves += p to to
        }
        return RenamePlan(moves, skipped)
    }

    internal fun renameFiles(source: FolderSource, rules: RenameRules): String {
        val files = source.files().take(MAX_RENAME + 1).toList()
        if (files.size > MAX_RENAME) throw ToolRefusal("That folder has more than $MAX_RENAME files. Choose a smaller folder.")
        val byPath = files.associateBy { it.path }
        val plan = planRename(files.map { it.path }, rules)
        var done = 0; val failed = mutableListOf<Pair<String, String>>()
        val out = mutableListOf<String>()
        if (rules.apply) {
            for ((from, to) in plan.moves) {
                if (try { source.rename(byPath.getValue(from), to.substringAfterLast('/')) } catch (e: Exception) { false }) done++ else failed += from to "could not be renamed"
            }
            out += "Renamed $done of ${files.size} files in ${source.name}."
        } else {
            out += "Preview for ${source.name}: ${plan.moves.size} of ${files.size} files would be renamed. Nothing has been changed. Turn on Apply to rename them."
        }
        plan.moves.take(500).forEach { out += "${it.first}  ->  ${it.second}" }
        if (plan.moves.size > 500) out += "and ${plan.moves.size - 500} more"
        if (plan.skipped.isNotEmpty()) { out += ""; out += "Skipped ${plan.skipped.size}:"; plan.skipped.take(100).forEach { out += "${it.first}: ${it.second}" } }
        if (failed.isNotEmpty()) { out += ""; out += "Could not rename ${failed.size}:"; failed.take(100).forEach { out += "${it.first}: ${it.second}" } }
        if (rules.apply && done > 0) { out += ""; out += "To undo, rename each file in the list above from its new name back to its old name." }
        return out.joinToString("\n")
    }

    /** SHA-256 of a file or of its first `limit` bytes. Null if it cannot be read. */
    private fun hash(source: FolderSource, f: FolderFile, limit: Long): String? = try {
        val md = MessageDigest.getInstance("SHA-256")
        source.open(f).use { ins ->
            val buf = ByteArray(1 shl 20); var left = limit
            while (left > 0) {
                val n = ins.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
                if (n <= 0) break
                md.update(buf, 0, n); left -= n
            }
        }
        md.digest().joinToString("") { "%02x".format(it) }
    } catch (_: java.io.IOException) { null } catch (_: SecurityException) { null }

    internal fun bytes(n: Long): String = when {
        n < 1000 -> "$n bytes"
        n < 1_000_000 -> "%.1f KB".format(n / 1e3)
        n < 1_000_000_000 -> "%.1f MB".format(n / 1e6)
        n < 1_000_000_000_000 -> "%.2f GB".format(n / 1e9)
        else -> "%.2f TB".format(n / 1e12)
    }
}
