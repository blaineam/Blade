package com.wemiller.blade

import android.content.Context
import android.graphics.BitmapFactory
import com.googlecode.tesseract.android.TessBaseAPI
import com.wemiller.blade.nativetools.FolderFile
import com.wemiller.blade.nativetools.FolderSource
import com.wemiller.blade.nativetools.TextRecognizer
import java.io.File

/**
 * On-device text recognition with Tesseract (Apache 2.0). The language data ships in the app's assets and is copied to private
 * storage the first time a language is used. Nothing is downloaded and nothing leaves the device.
 */
class TesseractRecognizer(private val context: Context) : TextRecognizer {
    private val dataDir = File(context.filesDir, "tesseract")
    private var tess: TessBaseAPI? = null
    private var loaded = ""

    @Synchronized override fun recognize(source: FolderSource, file: FolderFile, languages: String): String? {
        val api = engine(languages) ?: return null
        val bitmap = try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            source.open(file).use { BitmapFactory.decodeStream(it, null, bounds) }
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 4000) sample *= 2   // keep memory sane on huge photos
            source.open(file).use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) }
        } catch (_: Exception) { null } ?: return null
        return try { api.setImage(bitmap); api.getUTF8Text() ?: "" } finally { bitmap.recycle() }
    }

    private fun engine(languages: String): TessBaseAPI? {
        if (tess != null && loaded == languages) return tess
        tess?.recycle(); tess = null
        for (lang in languages.split('+')) if (!copyData(lang)) return null
        val api = TessBaseAPI()
        if (!api.init(dataDir.absolutePath, languages)) { api.recycle(); return null }
        tess = api; loaded = languages
        return api
    }

    private fun copyData(lang: String): Boolean {
        val target = File(File(dataDir, "tessdata").apply { mkdirs() }, "$lang.traineddata")
        if (target.exists() && target.length() > 0) return true
        return try {
            context.assets.open("tessdata/$lang.traineddata").use { ins -> target.outputStream().use { ins.copyTo(it) } }
            true
        } catch (_: Exception) { target.delete(); false }
    }

    fun release() { synchronized(this) { tess?.recycle(); tess = null; loaded = "" } }
}
