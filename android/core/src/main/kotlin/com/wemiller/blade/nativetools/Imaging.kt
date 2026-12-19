package com.wemiller.blade.nativetools

import java.io.File
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/** Pixels as 0xAARRGGBB, not premultiplied, row by row from the top. */
class RawImage(val width: Int, val height: Int, val pixels: IntArray) {
    init { require(pixels.size == width * height) }
}

/** Picture pixels the pure maths below work on. The app supplies Android's decoder and encoder; tests supply the JVM's. */
interface ImageCanvas : AutoCloseable {
    /** Writes `rows` full rows starting at row `y0`. */
    fun write(y0: Int, rows: Int, argb: IntArray)
    /** Saves what was written as "png" or "jpeg" into `to`. False if it could not. */
    fun save(format: String, to: File): Boolean
}

interface ImageIo {
    /** Upright size (the camera's rotation applied), or null if it is not a readable picture. Reads the header only. */
    fun size(source: FolderSource, file: FolderFile): Pair<Int, Int>?
    /** The upright picture, reduced by a power of two while it has more than `maxPixels` pixels. Null if unreadable. */
    fun decode(source: FolderSource, file: FolderFile, maxPixels: Long): RawImage?
    fun canvas(width: Int, height: Int): ImageCanvas
}

/** The image maths for Enlarge and Remove Background. Pure Kotlin so the JVM tests cover it. */
object Imaging {
    private const val SUPPORT = 3

    private fun lanczos(x: Double): Double {
        val a = abs(x)
        if (a < 1e-9) return 1.0
        if (a >= SUPPORT) return 0.0
        val px = PI * a
        return SUPPORT * sin(px) * sin(px / SUPPORT) / (px * px)
    }

    /** For each output position, the first source index and the normalised weights of the taps around it (edges clamp). */
    private class Taps(val first: IntArray, val weights: Array<FloatArray>)

    private fun taps(outSize: Int, inSize: Int, scale: Int): Taps {
        val first = IntArray(outSize); val weights = Array(outSize) { FloatArray(2 * SUPPORT) }
        for (o in 0 until outSize) {
            val c = (o + 0.5) / scale - 0.5
            val f = floor(c).toInt() - SUPPORT + 1
            first[o] = f
            var sum = 0.0
            val w = DoubleArray(2 * SUPPORT) { lanczos(c - (f + it)) }
            for (v in w) sum += v
            for (k in w.indices) weights[o][k] = (w[k] / sum).toFloat()
        }
        return Taps(first, weights)
    }

    /**
     * Enlarges by a whole factor with Lanczos resampling, then an optional light sharpen, and hands the result to `sink` in strips of
     * rows from the top. Only a few source rows are kept resampled at a time, so memory stays near the size of the source plus the output.
     */
    fun enlarge(src: RawImage, scale: Int, sharpen: Boolean, sink: (y0: Int, rows: Int, argb: IntArray) -> Unit) {
        require(scale in 2..4)
        val w = src.width; val h = src.height; val nw = w * scale; val nh = h * scale
        val tx = taps(nw, w, scale); val ty = taps(nh, h, scale)
        val cache = HashMap<Int, FloatArray>()   // source row -> premultiplied RGBA floats at the new width

        fun hrow(r: Int): FloatArray = cache.getOrPut(r) {
            val base = r * w
            val out = FloatArray(nw * 4)
            for (x in 0 until nw) {
                var a = 0f; var pr = 0f; var pg = 0f; var pb = 0f
                val f = tx.first[x]; val ws = tx.weights[x]
                for (k in ws.indices) {
                    val sx = (f + k).coerceIn(0, w - 1)
                    val p = src.pixels[base + sx]
                    val pa = (p ushr 24) / 255f
                    val wk = ws[k]
                    a += wk * pa
                    pr += wk * pa * ((p shr 16) and 255); pg += wk * pa * ((p shr 8) and 255); pb += wk * pa * (p and 255)
                }
                val o = x * 4
                out[o] = pr; out[o + 1] = pg; out[o + 2] = pb; out[o + 3] = a
            }
            out
        }

        val acc = FloatArray(nw * 4)
        fun finalRow(y: Int, into: IntArray, at: Int) {
            java.util.Arrays.fill(acc, 0f)
            val f = ty.first[y]; val ws = ty.weights[y]
            for (k in ws.indices) {
                val row = hrow((f + k).coerceIn(0, h - 1)); val wk = ws[k]
                for (i in acc.indices) acc[i] += wk * row[i]
            }
            for (x in 0 until nw) {
                val o = x * 4
                val a = acc[o + 3].coerceIn(0f, 1f)
                val ai = (a * 255f).roundToInt()
                if (ai == 0) { into[at + x] = 0; continue }
                val r = (acc[o] / a).roundToInt().coerceIn(0, 255); val g = (acc[o + 1] / a).roundToInt().coerceIn(0, 255); val b = (acc[o + 2] / a).roundToInt().coerceIn(0, 255)
                into[at + x] = (ai shl 24) or (r shl 16) or (g shl 8) or b
            }
            // Keep only the source rows the next output row can still need.
            val keepFrom = if (y + 1 < nh) ty.first[y + 1] else Int.MAX_VALUE
            cache.keys.removeAll { it < keepFrom }
        }

        val strip = max(1, min(64, 4_000_000 / nw))
        val out = IntArray(strip * nw)
        if (!sharpen) {
            var y = 0
            while (y < nh) { val n = min(strip, nh - y); for (i in 0 until n) finalRow(y + i, out, i * nw); sink(y, n, out); y += n }
            return
        }
        // Sharpen needs the rows above and below, so keep a window of three finished rows.
        var prev = IntArray(nw); var cur = IntArray(nw); var next = IntArray(nw)
        finalRow(0, cur, 0)
        var y = 0
        while (y < nh) {
            val n = min(strip, nh - y)
            for (i in 0 until n) {
                val yy = y + i
                if (yy + 1 < nh) finalRow(yy + 1, next, 0) else System.arraycopy(cur, 0, next, 0, nw)
                sharpenRow(if (yy == 0) cur else prev, cur, next, out, i * nw, nw)
                val t = prev; prev = cur; cur = next; next = t
            }
            sink(y, n, out); y += n
        }
    }

    /** A light unsharp mask: the pixel plus half of its difference from the average of its four neighbours. Alpha is kept. */
    private fun sharpenRow(above: IntArray, cur: IntArray, below: IntArray, out: IntArray, at: Int, w: Int) {
        for (x in 0 until w) {
            val c = cur[x]
            val l = cur[max(0, x - 1)]; val r = cur[min(w - 1, x + 1)]; val u = above[x]; val d = below[x]
            var res = c and (255 shl 24)
            for (shift in intArrayOf(16, 8, 0)) {
                val v = (c shr shift) and 255
                val avg = (((l shr shift) and 255) + ((r shr shift) and 255) + ((u shr shift) and 255) + ((d shr shift) and 255)) / 4f
                res = res or ((v + 0.5f * (v - avg)).roundToInt().coerceIn(0, 255) shl shift)
            }
            out[at + x] = res
        }
    }

    // Background removal (the model works on 320 x 320; the rest is here so it can be tested without the model)

    const val MODEL_SIZE = 320
    private val MEAN = floatArrayOf(0.485f, 0.456f, 0.406f)
    private val STD = floatArrayOf(0.229f, 0.224f, 0.225f)

    /** The model input: the picture shrunk to 320 x 320 by averaging, scaled by its brightest value, then normalised. NCHW floats. */
    fun modelInput(img: RawImage): FloatArray {
        val n = MODEL_SIZE
        val rgb = FloatArray(3 * n * n)
        for (y in 0 until n) {
            val y0 = (y.toLong() * img.height / n).toInt(); val y1 = max(y0 + 1, ((y + 1).toLong() * img.height / n).toInt())
            for (x in 0 until n) {
                val x0 = (x.toLong() * img.width / n).toInt(); val x1 = max(x0 + 1, ((x + 1).toLong() * img.width / n).toInt())
                var r = 0L; var g = 0L; var b = 0L; var count = 0
                // Large footprints are sampled, not summed pixel by pixel, to keep a 16 MP photo quick.
                val sy = max(1, (y1 - y0) / 8); val sx = max(1, (x1 - x0) / 8)
                var yy = y0
                while (yy < y1) {
                    var xx = x0
                    while (xx < x1) {
                        val p = img.pixels[yy * img.width + xx]
                        val a = p ushr 24
                        // A transparent pixel counts as white, as it would on a page.
                        r += (((p shr 16) and 255) * a + 255 * (255 - a)) / 255; g += (((p shr 8) and 255) * a + 255 * (255 - a)) / 255; b += ((p and 255) * a + 255 * (255 - a)) / 255
                        count++; xx += sx
                    }
                    yy += sy
                }
                val i = y * n + x
                rgb[i] = r.toFloat() / count; rgb[n * n + i] = g.toFloat() / count; rgb[2 * n * n + i] = b.toFloat() / count
            }
        }
        val top = max(rgb.max(), 1e-6f)
        for (c in 0 until 3) for (i in 0 until n * n) rgb[c * n * n + i] = (rgb[c * n * n + i] / top - MEAN[c]) / STD[c]
        return rgb
    }

    /** Stretches the model's raw output to 0..1. Null if it has no variation (it found nothing). */
    fun normaliseMask(raw: FloatArray): FloatArray? {
        val lo = raw.min(); val hi = raw.max()
        if (hi - lo < 1e-3f) return null
        return FloatArray(raw.size) { ((raw[it] - lo) / (hi - lo)).coerceIn(0f, 1f) }
    }

    /** Fraction of the mask that is mostly subject; used to tell "nothing found" from "everything is the subject". */
    fun coverage(mask: FloatArray): Float = mask.count { it > 0.5f }.toFloat() / mask.size

    /**
     * The model's soft output leaves faint haze around edges and where the subject fades out. Values under 0.25 become fully clear and
     * over 0.85 fully solid, with a smooth step between, which removes the haze and keeps edges crisp.
     */
    fun settle(m: Float): Float { val x = ((m - 0.25f) / 0.6f).coerceIn(0f, 1f); return x * x * (3 - 2 * x) }

    /** The picture with its alpha set from the 320 x 320 mask, which is enlarged smoothly to the picture's size. */
    fun applyMask(img: RawImage, mask: FloatArray): RawImage {
        val n = MODEL_SIZE
        val out = IntArray(img.pixels.size)
        for (y in 0 until img.height) {
            val fy = ((y + 0.5f) * n / img.height - 0.5f).coerceIn(0f, n - 1f)
            val y0 = fy.toInt(); val y1 = min(n - 1, y0 + 1); val ty = fy - y0
            for (x in 0 until img.width) {
                val fx = ((x + 0.5f) * n / img.width - 0.5f).coerceIn(0f, n - 1f)
                val x0 = fx.toInt(); val x1 = min(n - 1, x0 + 1); val tx = fx - x0
                val top = mask[y0 * n + x0] * (1 - tx) + mask[y0 * n + x1] * tx
                val bottom = mask[y1 * n + x0] * (1 - tx) + mask[y1 * n + x1] * tx
                val m = settle(top * (1 - ty) + bottom * ty)
                val p = img.pixels[y * img.width + x]
                val a = ((p ushr 24) * m).roundToInt().coerceIn(0, 255)
                out[y * img.width + x] = (a shl 24) or (p and 0xFFFFFF)
            }
        }
        return RawImage(img.width, img.height, out)
    }

    /** Puts a picture with transparency on white, for formats without it (JPEG). */
    fun onWhite(argb: IntArray, count: Int = argb.size) {
        for (i in 0 until count) {
            val p = argb[i]; val a = p ushr 24
            if (a == 255) continue
            val r = (((p shr 16) and 255) * a + 255 * (255 - a)) / 255; val g = (((p shr 8) and 255) * a + 255 * (255 - a)) / 255; val b = ((p and 255) * a + 255 * (255 - a)) / 255
            argb[i] = (255 shl 24) or (r shl 16) or (g shl 8) or b
        }
    }
}
