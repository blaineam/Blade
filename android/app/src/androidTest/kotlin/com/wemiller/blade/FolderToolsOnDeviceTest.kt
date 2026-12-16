package com.wemiller.blade

import android.media.MediaMetadataRetriever
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.wemiller.blade.nativetools.DirSource
import com.wemiller.blade.nativetools.FolderPicker
import com.wemiller.blade.nativetools.Folders
import com.wemiller.blade.nativetools.NativeTools
import java.io.File
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.Timeout
import org.junit.runner.RunWith

/**
 * The device's real codecs, through the same entry the page uses (`NativeTools.run`). Uses a plain folder instead of the
 * system picker, which cannot be automated; the picker and the Storage Access Framework source are covered by build only.
 */
@RunWith(AndroidJUnit4::class)
class FolderToolsOnDeviceTest {
    @get:Rule val timeout: Timeout = Timeout.seconds(300)
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private lateinit var dir: File

    @Before fun setUp() {
        dir = File(context.cacheDir, "folder-tools-${System.nanoTime()}").apply { mkdirs() }
        InstrumentationRegistry.getInstrumentation().context.assets.open("clip-640x360.mp4").use { ins -> File(dir, "holiday.mp4").outputStream().use { ins.copyTo(it) } }
        File(dir, "copy of holiday.mp4").writeBytes(File(dir, "holiday.mp4").readBytes())
        File(dir, "notes.txt").writeText("not media")
        Folders.picker = FolderPicker { DirSource(dir) }
        Folders.converter = Media3Converter(context)
        InstrumentationRegistry.getInstrumentation().context.assets.open("text-line.png").use { ins -> File(dir, "sign.png").outputStream().use { ins.copyTo(it) } }
        Folders.recognizer = TesseractRecognizer(context)
    }

    @After fun tearDown() { Folders.picker = null; Folders.converter = null; Folders.recognizer = null; dir.deleteRecursively() }

    /** The folder tools allow one run a second; the pause keeps this test inside that rule instead of loosening it. */
    private fun run(tool: String, opts: JSONObject = JSONObject()): String { Thread.sleep(1_100); return NativeTools.run(tool, "", opts) }

    @Test fun findsTheDuplicateClip() {
        val out = run("native-duplicates")
        assertTrue(out, out.contains("1 sets of identical files") && out.contains("copy of holiday.mp4"))
    }

    @Test fun convertsWithTheDeviceEncoderAndKeepsTheOriginal() {
        val before = File(dir, "holiday.mp4").length()
        val out = run("native-transcode", JSONObject().put("preset", "h264-720"))
        assertTrue(out, out.contains("Converted 2 of 2 files"))
        val converted = File(dir, "Blade converted/holiday.mp4")
        assertTrue(out, converted.exists() && converted.length() > 0)
        assertEquals(before, File(dir, "holiday.mp4").length())
        val r = MediaMetadataRetriever()
        try {
            r.setDataSource(converted.absolutePath)
            assertEquals("360", r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT))   // never scaled up
            val ms = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)!!.toLong()
            assertTrue("duration $ms", ms in 800..1500)
        } finally { r.release() }
        // Second run: nothing left to do.
        assertTrue(run("native-transcode", JSONObject().put("preset", "h264-720")).contains("Converted 0 of 2 files"))
    }

    @Test fun readsTextFromAnImageOnTheDevice() {
        val out = run("native-ocr", JSONObject().put("languages", "en"))
        assertTrue(out, out.contains("Read 1 images") && out.uppercase().contains("BLADE READS THIS"))
    }

    @Test fun renamePreviewThenApply() {
        val preview = run("native-bulk-rename", JSONObject().put("prefix", "trip-"))
        assertTrue(preview, preview.contains("Nothing has been changed") && File(dir, "holiday.mp4").exists())
        val done = run("native-bulk-rename", JSONObject().put("prefix", "trip-").put("apply", true))
        assertTrue(done, done.contains("Renamed 4 of 4") && File(dir, "trip-holiday.mp4").exists() && !File(dir, "holiday.mp4").exists())
    }
}
