package com.wemiller.blade

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import com.wemiller.blade.nativetools.SubjectModel
import java.nio.FloatBuffer

/**
 * Finds the subject of a picture with U²-Net (the small "u2netp" model, Apache 2.0) on ONNX Runtime (MIT). The model ships inside
 * the app and runs on the device; nothing is downloaded and nothing leaves it.
 */
class OrtSubjectModel(private val context: Context) : SubjectModel {
    private var session: OrtSession? = null

    @Synchronized override fun predict(input: FloatArray): FloatArray {
        val env = OrtEnvironment.getEnvironment()
        val s = session ?: env.createSession(context.assets.open("models/u2netp.onnx").use { it.readBytes() }, OrtSession.SessionOptions().apply { setIntraOpNumThreads(2) }).also { session = it }
        val n = 320
        OnnxTensor.createTensor(env, FloatBuffer.wrap(input), longArrayOf(1, 3, n.toLong(), n.toLong())).use { tensor ->
            s.run(mapOf(s.inputNames.first() to tensor)).use { result ->
                @Suppress("UNCHECKED_CAST") val out = result[0].value as Array<Array<Array<FloatArray>>>   // 1 x 1 x 320 x 320
                val flat = FloatArray(n * n)
                for (y in 0 until n) System.arraycopy(out[0][0][y], 0, flat, y * n, n)
                return flat
            }
        }
    }

    @Synchronized override fun close() { session?.close(); session = null }
}
