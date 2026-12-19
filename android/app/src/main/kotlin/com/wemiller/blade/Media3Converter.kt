package com.wemiller.blade

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Handler
import android.os.HandlerThread
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import com.wemiller.blade.nativetools.FolderFile
import com.wemiller.blade.nativetools.FolderSource
import com.wemiller.blade.nativetools.MediaConverter
import java.io.File
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Batch convert on the device's hardware codecs (MediaCodec through Media3 Transformer). One file at a time. */
@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
class Media3Converter(private val context: Context) : MediaConverter {
    override fun convert(source: FolderSource, file: FolderFile, output: File, preset: String) {
        val uri = when (val h = file.handle) { is Uri -> h; is File -> Uri.fromFile(h); else -> throw IOException("Cannot open ${file.path}") }
        val audioOnly = preset == "audio-m4a"
        val targetHeight = when (preset) { "h264-720" -> 720; "hevc-4k" -> 2160; else -> 1080 }
        val item = EditedMediaItem.Builder(MediaItem.fromUri(uri)).apply {
            if (audioOnly) setRemoveVideo(true)
            else if (sourceHeight(uri) > targetHeight) setEffects(Effects(emptyList(), listOf(Presentation.createForHeight(targetHeight))))   // never scale up
        }.build()

        val thread = HandlerThread("blade-convert").apply { start() }
        val handler = Handler(thread.looper)
        val done = CountDownLatch(1)
        var failure: Exception? = null
        try {
            handler.post {
                try {
                    val transformer = Transformer.Builder(context)
                        .setLooper(thread.looper)
                        .setVideoMimeType(if (preset.startsWith("hevc")) MimeTypes.VIDEO_H265 else MimeTypes.VIDEO_H264)
                        .setAudioMimeType(MimeTypes.AUDIO_AAC)
                        .addListener(object : Transformer.Listener {
                            override fun onCompleted(composition: Composition, exportResult: ExportResult) { done.countDown() }
                            override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) { failure = exportException; done.countDown() }
                        }).build()
                    transformer.start(item, output.absolutePath)
                } catch (e: Exception) { failure = e; done.countDown() }
            }
            if (!done.await(2, TimeUnit.HOURS)) throw IOException("the conversion took too long")
            failure?.let { throw IOException(it.message ?: "the conversion failed", it) }
        } finally { thread.quitSafely() }
    }

    private fun sourceHeight(uri: Uri): Int {
        val r = MediaMetadataRetriever()
        return try {
            r.setDataSource(context, uri)
            val w = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
            val h = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
            val rotation = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            if (rotation == 90 || rotation == 270) w else h
        } catch (_: Exception) { 0 } finally { r.release() }
    }
}
