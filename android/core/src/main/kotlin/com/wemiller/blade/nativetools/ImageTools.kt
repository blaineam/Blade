package com.wemiller.blade.nativetools

import java.io.File

/** Finds the subject of a picture. The app supplies one built on ONNX Runtime; tests supply a fake. */
interface SubjectModel : AutoCloseable {
    /** `input` is 1 x 3 x 320 x 320 floats (see `Imaging.modelInput`); the answer is 320 x 320 floats, high where the subject is. */
    fun predict(input: FloatArray): FloatArray
    override fun close() {}
}

/** Enlarge Images and Remove Image Backgrounds: tools that read a picked folder and write copies into a new folder inside it. */
object ImageTools {
    @Volatile var io: ImageIo? = null
    @Volatile var subjectModel: SubjectModel? = null

    const val UPSCALED_FOLDER = "Blade upscaled"
    const val CUTOUTS_FOLDER = "Blade cutouts"
    /** Larger results are skipped: they would not fit in the memory of a phone. */
    internal const val MAX_OUTPUT_PIXELS = 36_000_000L
    /** Pictures with more pixels than this are reduced before the cutout (by whole halvings). */
    internal const val MAX_CUTOUT_PIXELS = 16_000_000L
    internal const val MAX_IMAGES = 500
    private const val BATCH_MILLIS = 3600_000L
    private val IMAGE_EXT = setOf("png", "jpg", "jpeg", "webp", "bmp", "gif", "heic", "heif")

    private class Skip(val reason: String) : Exception(reason)

    fun upscale(scale: Int, sharpen: Boolean, format: String, overwrite: Boolean): String = Folders.rate.run("folder") {
        if (scale !in 2..4) throw ToolRefusal("Choose 2x, 3x or 4x.")
        if (format != "png" && format != "jpeg") throw ToolRefusal("Choose PNG or JPEG.")
        val i = io ?: throw ToolRefusal("Enlarging images is not available on this device.")
        val source = (Folders.picker ?: throw ToolRefusal("Choosing a folder is not available on this device.")).pick() ?: throw ToolRefusal("No folder was chosen.")
        upscaleFolder(source, i, scale, sharpen, format, overwrite, BATCH_MILLIS)
    }

    fun removeBackground(overwrite: Boolean): String = Folders.rate.run("folder") {
        val i = io ?: throw ToolRefusal("Removing backgrounds is not available on this device.")
        val m = subjectModel ?: throw ToolRefusal("Removing backgrounds is not available on this device.")
        val source = (Folders.picker ?: throw ToolRefusal("Choosing a folder is not available on this device.")).pick() ?: throw ToolRefusal("No folder was chosen.")
        try { cutoutFolder(source, i, m, overwrite, BATCH_MILLIS) } finally { m.close() }
    }

    internal fun upscaleFolder(source: FolderSource, io: ImageIo, scale: Int, sharpen: Boolean, format: String, overwrite: Boolean, maxMillis: Long, now: () -> Long = System::currentTimeMillis): String {
        val ext = if (format == "png") "png" else "jpg"
        val b = batch(source, UPSCALED_FOLDER, "-${scale}x", ext, overwrite, maxMillis, now) { f, temp ->
            val (w, h) = io.size(source, f) ?: throw Skip("could not be read")
            if (w.toLong() * scale * h * scale > MAX_OUTPUT_PIXELS) throw Skip("would be larger than ${MAX_OUTPUT_PIXELS / 1_000_000} megapixels")
            val img = io.decode(source, f, Long.MAX_VALUE) ?: throw Skip("could not be read")
            io.canvas(w * scale, h * scale).use { canvas ->
                val nw = w * scale
                Imaging.enlarge(img, scale, sharpen) { y0, rows, px ->
                    if (format == "jpeg") Imaging.onWhite(px, rows * nw)
                    canvas.write(y0, rows, px)
                }
                if (!canvas.save(format, temp)) throw Skip("could not be saved")
            }
            null
        }
        val head = "Enlarged ${b.done} of ${b.total} images ${scale}x with high-quality resampling into \"$UPSCALED_FOLDER\" inside ${source.name}: ${Folders.bytes(b.before)} -> ${Folders.bytes(b.after)}." + b.tail()
        return head + "\nYour original files were not changed.\n\n" + b.lines.joinToString("\n")
    }

    internal fun cutoutFolder(source: FolderSource, io: ImageIo, model: SubjectModel, overwrite: Boolean, maxMillis: Long, now: () -> Long = System::currentTimeMillis): String {
        var none = 0
        val b = batch(source, CUTOUTS_FOLDER, "", "png", overwrite, maxMillis, now) { f, temp ->
            val img = io.decode(source, f, MAX_CUTOUT_PIXELS) ?: throw Skip("could not be read")
            val mask = Imaging.normaliseMask(model.predict(Imaging.modelInput(img)))
            if (mask == null || Imaging.coverage(mask) < 0.002f) { none++; throw Skip("no subject was found") }
            val cut = Imaging.applyMask(img, mask)
            io.canvas(cut.width, cut.height).use { canvas ->
                canvas.write(0, cut.height, cut.pixels)
                if (!canvas.save("png", temp)) throw Skip("could not be saved")
            }
            val full = io.size(source, f)
            if (full != null && (full.first != cut.width || full.second != cut.height)) "reduced from ${full.first} x ${full.second} to fit in memory" else null
        }
        val head = "Cut out the subject in ${b.done} of ${b.total} images on this device, as PNG files with a transparent background in \"$CUTOUTS_FOLDER\" inside ${source.name}." + (if (none > 0) " No subject found in $none." else "") + b.tail()
        return head + "\nYour original files were not changed.\n\n" + b.lines.joinToString("\n")
    }

    private class Batch {
        var total = 0; var done = 0; var skipped = 0; var failed = 0; var before = 0L; var after = 0L; var stopped = false
        val lines = mutableListOf<String>()
        fun tail(): String = buildString {
            if (skipped > 0) append(" Skipped $skipped.")
            if (failed > 0) append(" Failed $failed.")
            if (stopped) append(" It ran out of time, so the rest were left for the next run.")
        }
    }

    /** Runs `work` for each image. It writes its result to `temp`, may throw `Skip`, and may return a note for the report line. */
    private fun batch(source: FolderSource, outFolder: String, suffix: String, ext: String, overwrite: Boolean, maxMillis: Long, now: () -> Long, work: (FolderFile, File) -> String?): Batch {
        val start = now()
        val files = source.files()
            .filter { f -> f.path.substringAfterLast('.', "").lowercase() in IMAGE_EXT && !f.path.startsWith("$UPSCALED_FOLDER/") && !f.path.startsWith("$CUTOUTS_FOLDER/") }
            .take(MAX_IMAGES + 1).toList().sortedBy { it.path }
        if (files.size > MAX_IMAGES) throw ToolRefusal("That folder has more than $MAX_IMAGES images. Choose a smaller folder.")
        if (files.isEmpty()) throw ToolRefusal("No images were found in that folder.")
        val b = Batch(); b.total = files.size
        val used = HashSet<String>()
        val temp = java.nio.file.Files.createTempFile("blade-image", ".$ext").toFile()
        try {
            for (f in files) {
                if (now() - start > maxMillis) { b.stopped = true; break }
                val stem = f.path.substringBeforeLast('.', f.path)
                var target = "$outFolder/$stem$suffix.$ext"
                if (!used.add(target)) { target = "$outFolder/$stem-${f.path.substringAfterLast('.', "").lowercase()}$suffix.$ext"; used.add(target) }
                if (source.exists(target) && !overwrite) { b.skipped++; b.lines += "${f.path}: already done, skipped"; continue }
                val t0 = now()
                try {
                    temp.delete()
                    val note = work(f, temp)
                    if (!temp.exists() || temp.length() == 0L) throw java.io.IOException("no picture was made")
                    if (!source.write(target, temp)) throw java.io.IOException("the result could not be saved in the folder")
                    b.before += f.size; b.after += temp.length(); b.done++
                    b.lines += "${f.path}: ${Folders.bytes(f.size)} -> ${Folders.bytes(temp.length())} in ${(now() - t0 + 500) / 1000} s" + (note?.let { " ($it)" } ?: "")
                } catch (e: Skip) { b.skipped++; b.lines += "${f.path}: ${e.reason}, skipped"
                } catch (_: OutOfMemoryError) { b.skipped++; b.lines += "${f.path}: not enough memory for a picture this large, skipped"
                } catch (e: Exception) { b.failed++; b.lines += "${f.path}: failed (${e.message ?: e.javaClass.simpleName})" }
            }
        } finally { temp.delete() }
        return b
    }
}
