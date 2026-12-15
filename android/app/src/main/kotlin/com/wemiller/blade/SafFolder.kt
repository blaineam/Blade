package com.wemiller.blade

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import com.wemiller.blade.nativetools.FolderFile
import com.wemiller.blade.nativetools.FolderSource
import java.io.InputStream

/** A folder the person picked with the system picker (Storage Access Framework). Reads only; hidden files are skipped. */
class SafFolder(private val context: Context, private val tree: Uri, override val name: String) : FolderSource {
    override fun files(): Sequence<FolderFile> = sequence {
        val stack = ArrayDeque<Pair<String, String>>()   // document id, path so far
        stack.add(DocumentsContract.getTreeDocumentId(tree) to "")
        while (stack.isNotEmpty()) {
            val (id, prefix) = stack.removeLast()
            val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, id)
            val cols = arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE)
            val rows = mutableListOf<Array<Any?>>()
            context.contentResolver.query(children, cols, null, null, null)?.use { c ->
                while (c.moveToNext()) rows += arrayOf(c.getString(0), c.getString(1), c.getString(2), if (c.isNull(3)) -1L else c.getLong(3))
            }
            for (r in rows) {
                val childId = r[0] as String; val display = r[1] as? String ?: continue
                if (display.startsWith(".")) continue
                val path = if (prefix.isEmpty()) display else "$prefix/$display"
                if (r[2] == DocumentsContract.Document.MIME_TYPE_DIR) stack.add(childId to path)
                else yield(FolderFile(path, r[3] as Long, DocumentsContract.buildDocumentUriUsingTree(tree, childId)))
            }
        }
    }

    override fun open(file: FolderFile): InputStream =
        context.contentResolver.openInputStream(file.handle as Uri) ?: throw java.io.IOException("Cannot open ${file.path}")

    override fun rename(file: FolderFile, newName: String): Boolean = try {
        DocumentsContract.renameDocument(context.contentResolver, file.handle as Uri, newName) != null
    } catch (_: Exception) { false }
}
