package com.wemiller.blade

import com.wemiller.blade.nativetools.DirSource
import com.wemiller.blade.nativetools.FolderFile
import com.wemiller.blade.nativetools.FolderSource
import com.wemiller.blade.nativetools.Folders
import com.wemiller.blade.nativetools.ImageCanvas
import com.wemiller.blade.nativetools.ImageIo
import com.wemiller.blade.nativetools.ImageTools
import com.wemiller.blade.nativetools.Imaging
import com.wemiller.blade.nativetools.RawImage
import com.wemiller.blade.nativetools.SubjectModel
import com.wemiller.blade.nativetools.ToolRefusal
import com.wemiller.blade.nativetools.VersionCodes
import java.awt.image.BufferedImage
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** The JVM stand-in for Android's decoder and encoder. */
private class JvmImageIo : ImageIo {
    override fun size(source: FolderSource, file: FolderFile): Pair<Int, Int>? =
        try { source.open(file).use { ImageIO.read(it) }?.let { it.width to it.height } } catch (_: Exception) { null }
    override fun decode(source: FolderSource, file: FolderFile, maxPixels: Long): RawImage? {
        val img = try { source.open(file).use { ImageIO.read(it) } } catch (_: Exception) { null } ?: return null
        var step = 1
        while (img.width.toLong() / step * (img.height / step) > maxPixels) step *= 2
        val w = img.width / step; val h = img.height / step
        return RawImage(w, h, IntArray(w * h) { img.getRGB((it % w) * step, (it / w) * step) })
    }
    override fun canvas(width: Int, height: Int): ImageCanvas = object : ImageCanvas {
        val bmp = BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB)
        override fun write(y0: Int, rows: Int, argb: IntArray) = bmp.setRGB(0, y0, width, rows, argb, 0, width)
        override fun save(format: String, to: File): Boolean {
            val out = if (format == "png") bmp else BufferedImage(width, height, BufferedImage.TYPE_INT_RGB).also { it.createGraphics().drawImage(bmp, 0, 0, null) }
            return ImageIO.write(out, if (format == "png") "png" else "jpg", to)
        }
        override fun close() {}
    }
}

class ImagingTest {
    private fun tempDir(): File = java.nio.file.Files.createTempDirectory("blade-img").toFile().also { it.deleteOnExit() }
    private fun twoColour(w: Int, h: Int) = RawImage(w, h, IntArray(w * h) { if (it % w < w / 2) 0xFFFF0000.toInt() else 0xFF0000FF.toInt() })
    private fun writePng(f: File, img: RawImage) {
        f.parentFile.mkdirs()
        val b = BufferedImage(img.width, img.height, BufferedImage.TYPE_INT_ARGB); b.setRGB(0, 0, img.width, img.height, img.pixels, 0, img.width)
        ImageIO.write(b, "png", f)
    }
    private fun collect(src: RawImage, scale: Int, sharpen: Boolean): IntArray {
        val out = IntArray(src.width * scale * src.height * scale); val nw = src.width * scale
        Imaging.enlarge(src, scale, sharpen) { y0, rows, px -> System.arraycopy(px, 0, out, y0 * nw, rows * nw) }
        return out
    }

    @Test fun aFlatPictureStaysFlatAtEveryScale() {
        for (scale in 2..4) for (sharpen in listOf(false, true)) {
            val out = collect(RawImage(7, 5, IntArray(35) { 0xFF336699.toInt() }), scale, sharpen)
            assertEquals(35 * scale * scale, out.size)
            assertTrue(out.all { it == 0xFF336699.toInt() }, "scale $scale sharpen $sharpen")
        }
    }

    @Test fun enlargingKeepsTheTwoHalvesAndSmoothsTheEdge() {
        val out = collect(twoColour(20, 10), 3, false); val nw = 60
        val left = out[15 * nw + 5]; val right = out[15 * nw + 55]
        assertEquals(0xFF, (left shr 16) and 255); assertEquals(0xFF, right and 255)
        // The edge is between two columns: a Lanczos edge passes through mixed colours rather than jumping.
        val mixed = (0 until nw).count { val p = out[15 * nw + it]; ((p shr 16) and 255) in 20..235 }
        assertTrue(mixed in 1..8, "mixed=$mixed")
    }

    @Test fun transparencyDoesNotBleedColourIntoTheEdge() {
        // An opaque red pixel next to a fully transparent one: no darkened or tinted halo, and the transparent side stays transparent far away.
        val src = RawImage(8, 2, IntArray(16) { if (it % 8 < 4) 0xFFFF0000.toInt() else 0x00000000 })
        val out = collect(src, 2, false)
        for (p in out) { val a = p ushr 24; if (a > 0) { assertEquals(0xFF, (p shr 16) and 255, "red channel $p"); assertEquals(0, p and 255) } }
        assertEquals(0, out[2 * 16 + 15] ushr 24)
    }

    @Test fun sharpenAddsLocalContrastAtAnEdgeButNeverLeavesTheRange() {
        val src = RawImage(10, 10, IntArray(100) { if (it % 10 < 5) 0xFF606060.toInt() else 0xFFA0A0A0.toInt() })
        val soft = collect(src, 2, false); val sharp = collect(src, 2, true)
        val row = 8 * 20
        val darkSoft = soft.slice(row until row + 20).minOf { it and 255 }; val darkSharp = sharp.slice(row until row + 20).minOf { it and 255 }
        assertTrue(darkSharp <= darkSoft); assertTrue(sharp.any { (it and 255) != (soft[sharp.indexOf(it)] and 255) })
        assertTrue(sharp.all { (it and 255) in 0..255 })
    }

    @Test fun stripsArriveInOrderAndCoverEveryRowOnce() {
        val src = twoColour(30, 40); val seen = IntArray(40 * 2)
        Imaging.enlarge(src, 2, true) { y0, rows, _ -> for (r in y0 until y0 + rows) seen[r]++ }
        assertTrue(seen.all { it == 1 })
    }

    @Test fun modelInputIsNormalisedChannelsFirst() {
        val img = RawImage(640, 480, IntArray(640 * 480) { 0xFF808080.toInt() })
        val input = Imaging.modelInput(img)
        assertEquals(3 * 320 * 320, input.size)
        // Grey everywhere: after dividing by its own maximum every value is 1, so each channel is (1 - mean) / std.
        assertEquals((1f - 0.485f) / 0.229f, input[0], 1e-3f); assertEquals((1f - 0.406f) / 0.225f, input[2 * 320 * 320 + 5], 1e-3f)
    }

    @Test fun maskNormalisingAndCoverage() {
        assertEquals(null, Imaging.normaliseMask(FloatArray(100) { 0.3f }))
        val m = Imaging.normaliseMask(FloatArray(100) { if (it < 25) 0.9f else 0.1f })!!
        assertEquals(1f, m.max()); assertEquals(0f, m.min()); assertEquals(0.25f, Imaging.coverage(m), 1e-6f)
    }

    @Test fun applyMaskSetsAlphaFromTheEnlargedMask() {
        val n = Imaging.MODEL_SIZE
        val mask = FloatArray(n * n) { if (it % n < n / 2) 1f else 0f }
        val out = Imaging.applyMask(twoColour(64, 32), mask)
        assertEquals(255, out.pixels[16 * 64 + 4] ushr 24); assertEquals(0, out.pixels[16 * 64 + 60] ushr 24)
        assertEquals(0xFF, (out.pixels[16 * 64 + 4] shr 16) and 255)
        assertEquals(64, out.width)
    }

    @Test fun settleClearsHazeAndKeepsEdgesSolid() {
        assertEquals(0f, Imaging.settle(0.1f)); assertEquals(0f, Imaging.settle(0.25f))
        assertEquals(1f, Imaging.settle(0.85f)); assertEquals(1f, Imaging.settle(0.99f))
        assertEquals(0.5f, Imaging.settle(0.55f), 1e-6f)
        var last = -1f; for (i in 0..100) { val v = Imaging.settle(i / 100f); assertTrue(v >= last); last = v }   // never reverses
        // A faint 0.2 haze across the picture ends up fully transparent.
        val haze = Imaging.applyMask(twoColour(32, 32), FloatArray(320 * 320) { 0.2f })
        assertTrue(haze.pixels.all { it ushr 24 == 0 })
    }

    @Test fun jpegFlattensOntoWhite() {
        val px = intArrayOf(0x00000000, 0x80FF0000.toInt(), 0xFF00FF00.toInt())
        Imaging.onWhite(px)
        assertEquals(0xFFFFFFFF.toInt(), px[0]); assertEquals(0xFF00FF00.toInt(), px[2])
        assertEquals(0xFF, (px[1] shr 16) and 255); assertTrue(((px[1] shr 8) and 255) in 120..135)
    }

    // The folder tools around it

    private fun tools(dir: File) { Folders.rate = com.wemiller.blade.nativetools.RateLimiter(minGapMillis = 0); Folders.picker = com.wemiller.blade.nativetools.FolderPicker { DirSource(dir) }; ImageTools.io = JvmImageIo() }

    @Test fun enlargesAFolderAndLeavesOriginalsAndSkipsItsOwnOutput() {
        val dir = tempDir(); writePng(File(dir, "a.png"), twoColour(20, 10)); writePng(File(dir, "sub/b.png"), twoColour(8, 8)); File(dir, "n.txt").writeText("x")
        val before = File(dir, "a.png").readBytes()
        val io = JvmImageIo(); val src = DirSource(dir)
        val out = ImageTools.upscaleFolder(src, io, 3, true, "png", false, 60_000)
        assertContains(out, "Enlarged 2 of 2 images 3x")
        val big = ImageIO.read(File(dir, "Blade upscaled/a-3x.png")); assertEquals(60, big.width); assertEquals(30, big.height)
        assertEquals(24, ImageIO.read(File(dir, "Blade upscaled/sub/b-3x.png")).width)
        assertTrue(File(dir, "a.png").readBytes().contentEquals(before))
        val again = ImageTools.upscaleFolder(src, io, 3, true, "png", false, 60_000)
        assertContains(again, "Enlarged 0 of 2 images"); assertContains(again, "Skipped 2")
        assertContains(ImageTools.upscaleFolder(src, io, 3, true, "png", true, 60_000), "Enlarged 2 of 2")
    }

    @Test fun jpegOutputAndTooLargeResultsAreHandled() {
        val dir = tempDir(); writePng(File(dir, "a.png"), twoColour(20, 10)); writePng(File(dir, "wide.png"), twoColour(3200, 3200))
        val out = ImageTools.upscaleFolder(DirSource(dir), JvmImageIo(), 2, false, "jpeg", false, 120_000)
        assertTrue(File(dir, "Blade upscaled/a-2x.jpg").length() > 0)
        assertContains(out, "would be larger than 36 megapixels"); assertContains(out, "Enlarged 1 of 2")
        assertFalse(File(dir, "Blade upscaled/wide-2x.jpg").exists())
    }

    @Test fun enlargeRefusalsAreFriendly() {
        val empty = tempDir(); tools(empty)
        assertFailsWith<ToolRefusal> { ImageTools.upscale(2, true, "png", false) }          // no images
        assertFailsWith<ToolRefusal> { ImageTools.upscale(9, true, "png", false) }
        assertFailsWith<ToolRefusal> { ImageTools.upscale(2, true, "gif", false) }
        Folders.picker = com.wemiller.blade.nativetools.FolderPicker { null }
        assertFailsWith<ToolRefusal> { ImageTools.upscale(2, true, "png", false) }          // cancelled
    }

    private class FakeModel(val subject: (FloatArray) -> FloatArray?) : SubjectModel {
        var closed = false
        override fun predict(input: FloatArray): FloatArray = subject(input) ?: FloatArray(320 * 320)
        override fun close() { closed = true }
    }

    @Test fun cutoutKeepsTheSubjectAndReportsPicturesWithNone() {
        val dir = tempDir(); writePng(File(dir, "a.png"), twoColour(64, 32)); writePng(File(dir, "flat.png"), twoColour(16, 16))
        var call = 0
        val model = FakeModel { _ ->
            call++
            // Pictures are visited in name order: a.png has its subject on the left half, flat.png has none.
            if (call == 1) FloatArray(320 * 320) { if (it % 320 < 160) 0.95f else 0.05f } else null
        }
        val out = ImageTools.cutoutFolder(DirSource(dir), JvmImageIo(), model, false, 60_000)
        assertContains(out, "Cut out the subject in 1 of 2 images"); assertContains(out, "No subject found in 1")
        val cut = ImageIO.read(File(dir, "Blade cutouts/a.png"))
        assertEquals(255, cut.getRGB(4, 16) ushr 24); assertEquals(0, cut.getRGB(60, 16) ushr 24)
        assertFalse(File(dir, "Blade cutouts/flat.png").exists())
        val again = ImageTools.cutoutFolder(DirSource(dir), JvmImageIo(), FakeModel { null }, false, 60_000)
        assertContains(again, "Skipped")
    }

    @Test fun cutoutReducesHugePicturesAndSaysSo() {
        val dir = tempDir(); writePng(File(dir, "big.png"), twoColour(4200, 4200))   // 17.6 MP, over the 16 MP cutout limit
        val out = ImageTools.cutoutFolder(DirSource(dir), JvmImageIo(), FakeModel { FloatArray(320 * 320) { if (it % 320 < 160) 1f else 0f } }, false, 120_000)
        assertContains(out, "reduced from 4200 x 4200 to fit in memory")
        assertEquals(2100, ImageIO.read(File(dir, "Blade cutouts/big.png")).width)
    }

    @Test fun cutoutNeedsAModelAndClosesIt() {
        val dir = tempDir(); writePng(File(dir, "a.png"), twoColour(16, 16)); tools(dir)
        ImageTools.subjectModel = null
        assertFailsWith<ToolRefusal> { ImageTools.removeBackground(false) }
        val m = FakeModel { FloatArray(320 * 320) { if (it % 320 < 160) 1f else 0f } }
        ImageTools.subjectModel = m
        Folders.rate = com.wemiller.blade.nativetools.RateLimiter(minGapMillis = 0)
        assertContains(ImageTools.removeBackground(false), "Cut out the subject in 1 of 1")
        assertTrue(m.closed)
    }
}

class DeepLinkTest {
    @Test fun toolLinksBecomePagePathsAndNothingElseDoes() {
        assertEquals("/native-remove-bg/", com.wemiller.blade.nativetools.DeepLinks.toolPath("blade", "tool", listOf("native-remove-bg")))
        assertEquals("/base64-encode/", com.wemiller.blade.nativetools.DeepLinks.toolPath("blade", "tool", listOf("base64-encode")))
        for (bad in listOf(listOf("../x"), listOf("a/b"), listOf("A"), listOf(""), listOf("x".repeat(81)), listOf("a", "b"), emptyList(), listOf("a b"), listOf("a?b"), listOf("%2e%2e")))
            assertEquals(null, com.wemiller.blade.nativetools.DeepLinks.toolPath("blade", "tool", bad), bad.toString())
        assertEquals(null, com.wemiller.blade.nativetools.DeepLinks.toolPath("https", "tool", listOf("x")))
        assertEquals(null, com.wemiller.blade.nativetools.DeepLinks.toolPath("blade", "license", listOf("x")))
        assertEquals(null, com.wemiller.blade.nativetools.DeepLinks.toolPath(null, null, emptyList()))
    }
}

class VersionCodesTest {
    private val abis = listOf("armeabi-v7a", "x86", "x86_64", "arm64-v8a")

    @Test fun theFourFilesAndTheUniversalOneAllDiffer() {
        val codes = abis.map { VersionCodes.code(7, it) } + VersionCodes.code(7, null)
        assertEquals(5, codes.toSet().size)
        assertEquals(listOf(71, 72, 73, 74), codes.take(4))
        assertTrue(VersionCodes.code(7, "arm64-v8a") > VersionCodes.code(7, "x86_64"))   // arm64 wins when several fit
    }

    @Test fun aHigherBaseAlwaysGivesAHigherCodeForEveryFile() {
        for (base in 1..300) for (a in abis + listOf(null)) for (b in abis + listOf(null)) {
            assertTrue(VersionCodes.code(base + 1, a) > VersionCodes.code(base, b), "$base $a -> ${base + 1} $b")
        }
    }

    @Test fun rejectsAnUnknownAbiAndAnOutOfRangeBase() {
        assertFailsWith<IllegalArgumentException> { VersionCodes.code(1, "mips") }
        assertFailsWith<IllegalArgumentException> { VersionCodes.code(0, "x86") }
    }

    @Test fun theGradleBuildUsesTheSameOffsets() {
        val gradle = java.io.File("../app/build.gradle.kts").readText()
        val line = Regex("""val abiOffsets = mapOf\((.*)\)""").find(gradle)!!.groupValues[1]
        val parsed = Regex(""""([a-z0-9_-]+)" to (\d)""").findAll(line).associate { it.groupValues[1] to it.groupValues[2].toInt() }
        assertEquals(VersionCodes.OFFSETS, parsed)
        assertTrue(gradle.contains("base * 10 +"))
    }
}
