package com.wemiller.blade

import com.wemiller.blade.bridge.BladeOrigin
import com.wemiller.blade.bridge.BridgeDispatcher
import com.wemiller.blade.bridge.BridgeException
import com.wemiller.blade.bridge.BridgeReply
import com.wemiller.blade.bridge.BridgeRequest
import com.wemiller.blade.bridge.EntitlementProvider
import com.wemiller.blade.bridge.ProductId
import com.wemiller.blade.bundle.SiteFiles
import com.wemiller.blade.bundle.WebBundleResolver
import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking

private class FakeSite(vararg paths: String) : SiteFiles {
    private val fileSet = paths.toSet()
    private val dirs = paths.flatMap { p -> p.split('/').dropLast(1).runningReduce { a, b -> "$a/$b" } }.toSet()
    override fun isFile(path: String) = path in fileSet
    override fun isDirectory(path: String) = path in dirs
}

class WebBundleTest {
    private val site = FakeSite("index.html", "404.html", "tool/index.html", "assets/x.wasm", "assets/app.js", "manifest.webmanifest")
    private val r = WebBundleResolver(site)

    @Test fun rootAndDirectoriesServeIndex() {
        assertEquals("index.html", r.resolve("/")!!.path)
        assertEquals("tool/index.html", r.resolve("/tool/")!!.path)
        assertEquals(200, r.resolve("/tool")!!.status)
    }

    @Test fun typesAreRight() {
        assertEquals("application/wasm", r.resolve("/assets/x.wasm")!!.mimeType)
        assertNull(r.resolve("/assets/x.wasm")!!.encoding)
        assertEquals("text/javascript", r.resolve("/assets/app.js")!!.mimeType)
        assertEquals("utf-8", r.resolve("/assets/app.js")!!.encoding)
        assertEquals("application/manifest+json", r.resolve("/manifest.webmanifest")!!.mimeType)
    }

    @Test fun unknownPathsAre404WithTheShell() {
        val x = r.resolve("/nope/nothing")!!
        assertEquals(404, x.status); assertEquals("404.html", x.path)
    }

    @Test fun neverLeavesTheSite() {
        for (p in listOf("/../secret", "/tool/../../secret", "/./index.html", "/a\u0000b", "/..\\x")) assertTrue(r.resolve(p)!!.status != 200, p)
    }

    @Test fun translatedUrlsGetTheEnglishPageWithTheLanguage() {
        val home = r.resolve("/de/")!!
        assertEquals(200, home.status); assertEquals("de", home.language); assertEquals("index.html", home.path)
        val tool = r.resolve("/pt-BR/tool/")!!
        assertEquals("pt-BR", tool.language); assertEquals("tool/index.html", tool.path)
        assertEquals(200, r.resolve("/zh-Hans/tool")!!.status)
    }

    @Test fun translatedUnknownPathsAre404WithTheShell() {
        val x = r.resolve("/ja/nothing-here/")!!
        assertEquals(404, x.status); assertEquals("ja", x.language); assertEquals("404.html", x.path)
    }

    @Test fun englishAndUnknownPrefixesAreNotLanguages() {
        assertEquals(404, r.resolve("/en/tool/")!!.status)
        assertEquals(404, r.resolve("/xx/tool/")!!.status)
        assertNull(r.resolve("/tool/")!!.language)
    }

    @Test fun aLanguagePrefixNeverMapsAssets() {
        assertEquals(404, r.resolve("/de/assets/x.wasm")!!.status)
    }

    @Test fun noNotFoundPageMeansNull() {
        assertNull(WebBundleResolver(FakeSite("index.html")).resolve("/x"))
    }

    @Test fun theDocumentLanguageIsSetOnlyForTranslatedPages() {
        val html = "<!doctype html><html lang=\"en\"><head>"
        assertEquals("<!doctype html><html lang=\"de\"><head>", WebBundleResolver.withLanguage(html, "de"))
        assertEquals(html, WebBundleResolver.withLanguage(html, null))
    }
}

private class FakeStore : EntitlementProvider {
    val ownedSet = mutableSetOf<String>()
    var failing = false
    val saved = mutableListOf<Triple<String, String, Int>>()
    override suspend fun owned() = ownedSet.toSet()
    override suspend fun purchase(product: String) { if (failing) throw BridgeException("declined"); ownedSet += product }
    override suspend fun restore() { if (failing) throw BridgeException("offline") }
    override suspend fun price(product: String): String? = if (product == "pro_launch") "$0" else null
    override suspend fun save(name: String, mime: String, bytes: ByteArray) { saved += Triple(name, mime, bytes.size) }
    var ran = mutableListOf<String>()
    override suspend fun runNative(tool: String, input: String, opts: org.json.JSONObject): String {
        if ("pro_launch" !in ownedSet) throw BridgeException("Blade Pro is required to run this tool.")
        ran += "$tool:$input:${opts.optString("port")}"; return "ran"
    }
}

class BridgeTest {
    private fun call(d: BridgeDispatcher, json: String, origin: String? = BladeOrigin.ORIGIN, main: Boolean = true) =
        runBlocking { d.handle(json, origin, main) }

    @Test fun entitlementThenPurchase() {
        val d = BridgeDispatcher(FakeStore())
        assertEquals(BridgeReply.Products(emptyList()), call(d, """{"id":1,"name":"entitlement"}""").second.getOrThrow())
        assertEquals(BridgeReply.Products(listOf("pro_launch")), call(d, """{"id":2,"name":"purchase","arg":"pro_launch"}""").second.getOrThrow())
        assertEquals(2, call(d, """{"id":2,"name":"restore"}""").first)
    }

    @Test fun nativeToolsNeedThePurchaseAnAllowedIdAndATrustedPage() {
        val store = FakeStore(); val d = BridgeDispatcher(store)
        val req = """{"id":7,"name":"native","arg":{"tool":"native-ping","input":"example.com","opts":{"port":443}}}"""
        assertTrue(call(d, req).second.isFailure, "locked without Pro")
        store.ownedSet += "pro_launch"
        assertEquals(BridgeReply.Text("ran"), call(d, req).second.getOrThrow())
        assertEquals(listOf("native-ping:example.com:443"), store.ran)
        val refused = call(d, """{"id":8,"name":"native","arg":{"tool":"rm-rf","input":""}}""")
        assertTrue(refused.second.isFailure, "unknown tool refused")
        assertEquals(8, refused.first, "a refused call is answered with its own id, so the page's promise rejects instead of hanging")
        assertTrue(call(d, req, origin = "https://evil.example").second.isFailure, "untrusted page refused")
        assertTrue(call(d, req, main = false).second.isFailure, "subframe refused")
        assertTrue(call(d, """{"id":9,"name":"native","arg":{"tool":"native-ping","input":"${"x".repeat(20_001)}"}}""").second.isFailure, "oversized input refused")
    }

    @Test fun priceIsTheStoresOrEmpty() {
        val d = BridgeDispatcher(FakeStore())
        assertEquals(BridgeReply.Text("$0"), call(d, """{"id":1,"name":"price","arg":"pro_launch"}""").second.getOrThrow())
        assertEquals(BridgeReply.Text(""), call(d, """{"id":1,"name":"price","arg":"pack_future"}""").second.getOrThrow())
    }

    @Test fun otherOriginsAndSubframesAreRefused() {
        val d = BridgeDispatcher(FakeStore())
        for ((origin, main) in listOf("https://evil.example" to true, null to true, BladeOrigin.ORIGIN to false, "http://${BladeOrigin.HOST}" to true)) {
            val result = call(d, """{"id":1,"name":"entitlement"}""", origin, main).second
            assertEquals("Untrusted origin", result.exceptionOrNull()?.message, "$origin $main")
        }
    }

    @Test fun malformedAndUnknownRequestsAreRefused() {
        val d = BridgeDispatcher(FakeStore())
        for (bad in listOf("not json", """{"name":"entitlement"}""", """{"id":1,"name":"format-disk"}""", """{"id":1,"name":"purchase","arg":"com.apple.x"}""", """{"id":1,"name":"price"}""")) {
            assertTrue(call(d, bad).second.isFailure, bad)
        }
        assertFailsWith<BridgeException> { BridgeRequest.decode("{") }
    }

    @Test fun storeFailuresSurfaceAsErrors() {
        val s = FakeStore().apply { failing = true }
        val result = call(BridgeDispatcher(s), """{"id":3,"name":"purchase","arg":"pro_launch"}""").second
        assertEquals("declined", result.exceptionOrNull()?.message)
    }

    @Test fun savingAFileDecodesItAndHandsItToTheShell() {
        val s = FakeStore()
        val data = Base64.getEncoder().encodeToString(ByteArray(5) { it.toByte() })
        call(BridgeDispatcher(s), """{"id":4,"name":"save","arg":{"name":"a.txt","mime":"text/plain","data":"$data"}}""").second.getOrThrow().let { assertEquals(BridgeReply.Done, it) }
        assertEquals(listOf(Triple("a.txt", "text/plain", 5)), s.saved)
        assertTrue(call(BridgeDispatcher(s), """{"id":5,"name":"save","arg":{"name":"a","mime":"x","data":"@@@"}}""").second.isFailure)
    }

    @Test fun repliesAreJsonTheFrontEndCanRead() {
        val ok = BridgeDispatcher.reply(7, Result.success(BridgeReply.Products(listOf("pro_launch"))))
        assertEquals("""{"id":7,"ok":true,"value":["pro_launch"]}""", ok)
        val bad = BridgeDispatcher.reply(8, Result.failure(BridgeException("nope")))
        assertEquals("""{"id":8,"ok":false,"error":"nope"}""", bad)
    }

    @Test fun productIdsAreStrict() {
        assertTrue(ProductId.isValid("pro_launch") && ProductId.isValid("pack_ai_tools"))
        for (bad in listOf("", "pack_", "pack_UPPER", "pro_other", "pack_a b", "pack_" + "a".repeat(60))) assertTrue(!ProductId.isValid(bad), bad)
    }
}
