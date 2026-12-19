package com.wemiller.blade.bridge

import org.json.JSONException
import org.json.JSONObject

/** The origin the bundled site runs on. Only pages from here may talk to the native bridge. */
object BladeOrigin {
    const val HOST = "appassets.androidplatform.net"
    const val ORIGIN = "https://$HOST"
    const val HOME = "$ORIGIN/"

    fun isTrusted(origin: String?): Boolean = origin == ORIGIN
}

/** A product id the page may ask about: `pro_launch` or a later `pack_<name>`. Anything else is refused. */
object ProductId {
    const val PRO = "pro_launch"

    fun isValid(id: String): Boolean {
        if (id == PRO) return true
        if (!id.startsWith("pack_") || id.length <= 5 || id.length > 48) return false
        return id.drop(5).all { it in 'a'..'z' || it in '0'..'9' || it == '_' }
    }
}

class BridgeException(message: String) : Exception(message)

sealed interface BridgeRequest {
    val id: Int
    data class Entitlement(override val id: Int) : BridgeRequest
    data class Restore(override val id: Int) : BridgeRequest
    data class Purchase(override val id: Int, val product: String) : BridgeRequest
    data class Price(override val id: Int, val product: String) : BridgeRequest
    data class Save(override val id: Int, val name: String, val mime: String, val base64: String) : BridgeRequest
    /** A native-only tool: its id, the input text and the options as JSON text. */
    data class Native(override val id: Int, val tool: String, val input: String, val opts: String) : BridgeRequest

    companion object {
        /** Decodes `{id, name, arg}` from the page. Throws [BridgeException] for anything else. */
        fun decode(text: String): BridgeRequest {
            val o = try { JSONObject(text) } catch (_: JSONException) { throw BridgeException("Malformed request") }
            val id = o.optInt("id", -1)
            val name = o.optString("name")
            if (id < 0) throw BridgeException("Malformed request")
            fun product(): String = o.optString("arg").takeIf { ProductId.isValid(it) } ?: throw BridgeException("Unknown product")
            return when (name) {
                "entitlement" -> Entitlement(id)
                "restore" -> Restore(id)
                "purchase" -> Purchase(id, product())
                "price" -> Price(id, product())
                "save" -> {
                    val arg = o.optJSONObject("arg") ?: throw BridgeException("Malformed request")
                    Save(id, arg.optString("name").take(200), arg.optString("mime").take(100), arg.optString("data"))
                }
                "native" -> {
                    val arg = o.optJSONObject("arg") ?: throw BridgeException("Malformed request")
                    val tool = arg.optString("tool")
                    if (tool !in com.wemiller.blade.nativetools.NativeTools.IDS) throw BridgeException("Unknown tool")
                    val input = arg.optString("input")
                    if (input.length > 20_000) throw BridgeException("Input too large")
                    Native(id, tool, input, (arg.optJSONObject("opts") ?: JSONObject()).toString())
                }
                else -> throw BridgeException("Malformed request")
            }
        }
    }
}

/** What a request resolves to: a list of product ids, a text value, or nothing. */
sealed interface BridgeReply {
    data class Products(val ids: List<String>) : BridgeReply
    data class Text(val text: String) : BridgeReply
    data object Done : BridgeReply
}

/** The shell side of the bridge. The direct build checks a signed licence key. There is no Play Billing anywhere. */
interface EntitlementProvider {
    suspend fun owned(): Set<String>
    suspend fun purchase(product: String)
    suspend fun restore()
    suspend fun price(product: String): String?
    /** Saves a file the page produced. */
    suspend fun save(name: String, mime: String, bytes: ByteArray)
    /** Runs a native-only tool (network and performance tools a browser cannot run) and returns its text result. */
    suspend fun runNative(tool: String, input: String, opts: JSONObject): String
}

/** Routes decoded requests to the provider. Pure logic, so the trust and validation rules are unit tested. */
class BridgeDispatcher(private val provider: EntitlementProvider) {
    suspend fun handle(text: String, sourceOrigin: String?, isMainFrame: Boolean): Pair<Int, Result<BridgeReply>> {
        val request = try {
            BridgeRequest.decode(text)
        } catch (e: BridgeException) {
            // Answer the page's request when its id can be read, so a refused call rejects instead of hanging forever.
            val id = try { JSONObject(text).optInt("id", -1) } catch (_: JSONException) { -1 }
            return id to Result.failure(e)
        }
        if (!BladeOrigin.isTrusted(sourceOrigin) || !isMainFrame) return request.id to Result.failure(BridgeException("Untrusted origin"))
        return request.id to runCatching {
            when (request) {
                is BridgeRequest.Entitlement -> BridgeReply.Products(provider.owned().sorted())
                is BridgeRequest.Purchase -> { provider.purchase(request.product); BridgeReply.Products(provider.owned().sorted()) }
                is BridgeRequest.Restore -> { provider.restore(); BridgeReply.Products(provider.owned().sorted()) }
                is BridgeRequest.Price -> BridgeReply.Text(provider.price(request.product).orEmpty())
                is BridgeRequest.Native -> BridgeReply.Text(provider.runNative(request.tool, request.input, JSONObject(request.opts)))
                is BridgeRequest.Save -> {
                    val bytes = try { java.util.Base64.getDecoder().decode(request.base64) } catch (_: IllegalArgumentException) { throw BridgeException("Malformed file") }
                    provider.save(request.name, request.mime, bytes)
                    BridgeReply.Done
                }
            }
        }
    }

    companion object {
        /** The JSON the page receives for a finished request. */
        fun reply(id: Int, result: Result<BridgeReply>): String = result.fold(
            onSuccess = { r ->
                val value: Any = when (r) {
                    is BridgeReply.Products -> org.json.JSONArray(r.ids)
                    is BridgeReply.Text -> r.text
                    BridgeReply.Done -> JSONObject.NULL
                }
                JSONObject().put("id", id).put("ok", true).put("value", value)
            },
            onFailure = { JSONObject().put("id", id).put("ok", false).put("error", it.message ?: "Failed") },
        ).toString()
    }
}
