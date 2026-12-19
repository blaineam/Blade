package com.wemiller.blade

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import androidx.core.graphics.createBitmap
import androidx.exifinterface.media.ExifInterface
import com.wemiller.blade.nativetools.FolderFile
import com.wemiller.blade.nativetools.FolderSource
import com.wemiller.blade.nativetools.ImageCanvas
import com.wemiller.blade.nativetools.ImageIo
import com.wemiller.blade.nativetools.RawImage
import java.io.File

/** Reads and writes pictures with Android's own codecs. Pictures come out upright: the camera's rotation is applied. */
class BitmapImageIo : ImageIo {
    private fun orientation(source: FolderSource, file: FolderFile): Int = try {
        source.open(file).use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) }
    } catch (_: Exception) { ExifInterface.ORIENTATION_NORMAL }

    private fun swapsSides(o: Int) = o == ExifInterface.ORIENTATION_ROTATE_90 || o == ExifInterface.ORIENTATION_ROTATE_270 ||
        o == ExifInterface.ORIENTATION_TRANSPOSE || o == ExifInterface.ORIENTATION_TRANSVERSE

    private fun bounds(source: FolderSource, file: FolderFile): Pair<Int, Int>? {
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        try { source.open(file).use { BitmapFactory.decodeStream(it, null, o) } } catch (_: Exception) { return null }
        return if (o.outWidth > 0 && o.outHeight > 0) o.outWidth to o.outHeight else null
    }

    override fun size(source: FolderSource, file: FolderFile): Pair<Int, Int>? {
        val (w, h) = bounds(source, file) ?: return null
        return if (swapsSides(orientation(source, file))) h to w else w to h
    }

    override fun decode(source: FolderSource, file: FolderFile, maxPixels: Long): RawImage? {
        val (w, h) = bounds(source, file) ?: return null
        var sample = 1
        while ((w / sample).toLong() * (h / sample) > maxPixels) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample; inPreferredConfig = Bitmap.Config.ARGB_8888 }
        var bmp = try { source.open(file).use { BitmapFactory.decodeStream(it, null, opts) } } catch (_: java.io.IOException) { null } ?: return null
        val m = Matrix()
        when (orientation(source, file)) {
            ExifInterface.ORIENTATION_ROTATE_90 -> m.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> m.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> m.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> m.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> m.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { m.postRotate(90f); m.postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_TRANSVERSE -> { m.postRotate(270f); m.postScale(-1f, 1f) }
        }
        if (!m.isIdentity) { val turned = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true); if (turned !== bmp) bmp.recycle(); bmp = turned }
        return try {
            val px = IntArray(bmp.width * bmp.height)
            bmp.getPixels(px, 0, bmp.width, 0, 0, bmp.width, bmp.height)
            RawImage(bmp.width, bmp.height, px)
        } finally { bmp.recycle() }
    }

    override fun canvas(width: Int, height: Int): ImageCanvas = object : ImageCanvas {
        private val bmp = createBitmap(width, height)
        override fun write(y0: Int, rows: Int, argb: IntArray) = bmp.setPixels(argb, 0, width, 0, y0, width, rows)
        override fun save(format: String, to: File): Boolean = to.outputStream().use {
            if (format == "png") bmp.compress(Bitmap.CompressFormat.PNG, 100, it) else bmp.compress(Bitmap.CompressFormat.JPEG, 92, it)
        }
        override fun close() = bmp.recycle()
    }
}
