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
