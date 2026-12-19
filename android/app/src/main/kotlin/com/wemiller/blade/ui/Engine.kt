package com.wemiller.blade.ui

import android.util.Base64
import android.webkit.WebView
import com.wemiller.blade.bridge.BladeOrigin
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import org.json.JSONArray
import org.json.JSONObject
import kotlin.coroutines.resume

/** A file going into a tool. */
class InFile(val name: String, val type: String, val bytes: ByteArray)

/** A file a tool produced. */
class OutFile(val name: String, val type: String, val bytes: ByteArray)

/** What a run gave back: text, files, or both. */
class Output(val text: String?, val files: List<OutFile>)

class ToolFailure(message: String) : Exception(message)

/**
 * Runs the tools the way the site does, in the hidden web view nobody sees: the same bundle, the same bridge and the same Pro check.
 * Every call must happen on the main thread (the web view's rule); `evaluateJavascript` answers are posted back there.
 */
class Engine(private val web: WebView) {
    private var next = 0

    /** Starts the engine over so it reads the entitlements again (after a key is accepted). */
    fun reload() { web.loadUrl(BladeOrigin.HOME) }

    private suspend fun eval(script: String): String? = suspendCancellableCoroutine { c -> web.evaluateJavascript(script) { c.resume(it) } }

    private suspend fun waitUntilReady() {
        repeat(250) {
            if (eval("typeof BladeHeadless === 'object'") == "true") return
            delay(120)
        }
        throw ToolFailure("The tool engine did not start.")
    }

    suspend fun run(tool: String, input: String, files: List<InFile>, options: Map<String, Any?>): Output {
        waitUntilReady()
        val key = "r${next++}"
        val payload = JSONArray().also { a -> files.forEach { a.put(JSONObject().put("name", it.name).put("type", it.type).put("b64", Base64.encodeToString(it.bytes, Base64.NO_WRAP))) } }
        val opts = JSONObject().also { o -> options.forEach { (k, v) -> o.put(k, v ?: JSONObject.NULL) } }
        eval("(async()=>{await BladeHeadless.ready; BladeHeadless.begin(${q(key)}, ${q(tool)}, ${q(input)}, $payload, $opts); return true})()")
        while (true) {
            val raw = eval("BladeHeadless.poll(${q(key)})")
            val text = raw?.let(::unquote) ?: throw ToolFailure("The tool engine stopped.")
            val state = JSONObject(text)
            if (state.optBoolean("done")) {
                if (state.has("error")) throw ToolFailure(state.getString("error"))
                val v = state.getJSONObject("value")
                val files = v.optJSONArray("files")?.let { a ->
                    (0 until a.length()).map { i -> a.getJSONObject(i).let { OutFile(it.getString("name"), it.optString("type"), Base64.decode(it.getString("b64"), Base64.DEFAULT)) } }
                }.orEmpty()
                return Output(if (v.has("text")) v.getString("text") else null, files)
            }
            delay(60)
        }
    }

    private fun q(s: String) = JSONObject.quote(s)

    /** `evaluateJavascript` hands back a JSON-encoded string for a string result; this undoes that one layer. */
    private fun unquote(s: String): String = if (s.length >= 2 && s.startsWith("\"")) JSONArray("[$s]").getString(0) else s
}
