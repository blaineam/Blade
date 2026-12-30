package com.wemiller.blade

import com.sun.net.httpserver.HttpServer
import com.wemiller.blade.nativetools.DirSource
import com.wemiller.blade.nativetools.Discovery
import com.wemiller.blade.nativetools.FolderPicker
import com.wemiller.blade.nativetools.MediaConverter
import com.wemiller.blade.nativetools.TextRecognizer
import com.wemiller.blade.nativetools.Folders
import com.wemiller.blade.nativetools.FoundService
import com.wemiller.blade.nativetools.Mdns
import com.wemiller.blade.nativetools.ServiceBrowser
import com.wemiller.blade.nativetools.NativeTools
import com.wemiller.blade.nativetools.Policy
import com.wemiller.blade.nativetools.RateLimiter
import com.wemiller.blade.nativetools.ToolRefusal
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.KeyStore
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import kotlin.concurrent.thread
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

private const val RDAP_DOMAIN = """{"objectClassName":"domain","ldhName":"EXAMPLE.COM","handle":"2336799_DOMAIN_COM-VRSN","status":["client delete prohibited","client transfer prohibited"],
"events":[{"eventAction":"registration","eventDate":"1995-08-14T04:00:00Z"},{"eventAction":"expiration","eventDate":"2027-08-13T04:00:00Z"},{"eventAction":"last changed","eventDate":"2026-01-16T18:26:39Z"}],
"nameservers":[{"ldhName":"A.IANA-SERVERS.NET"},{"ldhName":"B.IANA-SERVERS.NET"}],
"entities":[{"roles":["registrar"],"vcardArray":["vcard",[["version",{},"text","4.0"],["fn",{},"text","Example Registrar, Inc."]]]}],
"secureDNS":{"delegationSigned":true},"port43":"whois.example.test"}"""

class WhoisTest {
    init { Discovery.rate = RateLimiter(0) }

    @Test fun formatsADomainRecord() {
        val t = Discovery.formatRdap(RDAP_DOMAIN)
        assertTrue(t.contains("name: EXAMPLE.COM"), t); assertTrue(t.contains("registered: 1995-08-14T04:00:00Z")); assertTrue(t.contains("expires: 2027-08-13"))
        assertTrue(t.contains("nameservers: a.iana-servers.net, b.iana-servers.net")); assertTrue(t.contains("registrar: Example Registrar, Inc.")); assertTrue(t.contains("dnssec: signed"))
        assertTrue(t.contains("status: client delete prohibited, client transfer prohibited"))
    }

    @Test fun formatsAnAddressRecordAndRefusesGarbage() {
        val t = Discovery.formatRdap("""{"handle":"NET-1","startAddress":"192.0.2.0","endAddress":"192.0.2.255","name":"TEST-NET","country":"US","type":"ALLOCATION"}""")
        assertTrue(t.contains("range: 192.0.2.0 - 192.0.2.255") && t.contains("country: US"), t)
        assertFailsWith<ToolRefusal> { Discovery.formatRdap("not json") }
        assertFailsWith<ToolRefusal> { Discovery.formatRdap("{}") }
    }

    @Test fun asksTheRegistrationServiceAndMapsStatusCodes() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/domain/example.com") { ex -> ex.sendResponseHeaders(200, 0); ex.responseBody.use { it.write(RDAP_DOMAIN.toByteArray()) } }
        server.createContext("/domain/gone.test") { ex -> ex.sendResponseHeaders(404, -1); ex.close() }
        server.start()
        val old = Discovery.rdapBase
        try {
            Discovery.rdapBase = "http://127.0.0.1:${server.address.port}"
            assertTrue(Discovery.whois("Example.com").contains("registrar: Example Registrar"))
            val e = assertFailsWith<ToolRefusal> { Discovery.whois("gone.test") }
            assertTrue(e.message!!.contains("No registration record"))
            assertFailsWith<ToolRefusal> { Discovery.whois("http://example.com") }
        } finally { Discovery.rdapBase = old; server.stop(0) }
    }
}

/** A scripted one-connection mail server on loopback. [script] gets the line reader and a writer and may upgrade to TLS through [upgrade]. */
private class FakeMail(val script: (read: () -> Unit, write: (String) -> Unit, upgrade: () -> Pair<() -> Unit, (String) -> Unit>) -> Unit, implicitTls: Boolean = false) : AutoCloseable {
    val server: ServerSocket = if (implicitTls) tlsContext().serverSocketFactory.createServerSocket(0, 5, InetAddress.getByName("127.0.0.1")) else ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"))
    val port get() = server.localPort
    private val t = thread {
        try {
            val s = server.accept(); s.soTimeout = 5000
            if (s is SSLSocket) s.startHandshake()
            fun io(sock: Socket): Pair<() -> Unit, (String) -> Unit> {
                val r = BufferedReader(InputStreamReader(sock.getInputStream())); val w = sock.getOutputStream()
                return Pair({ r.readLine().let { } }, { l: String -> w.write("$l\r\n".toByteArray()); w.flush() })
            }
            var (read, write) = io(s)
            script(read, write) {
                val tls = tlsContext().socketFactory.createSocket(s, null, s.port, true) as SSLSocket
                tls.useClientMode = false; tls.startHandshake(); io(tls).also { read = it.first; write = it.second }
            }
        } catch (_: Exception) {}
    }
    override fun close() { server.close(); t.join(2000) }
    companion object {
        fun tlsContext(): SSLContext {
            val ks = KeyStore.getInstance("PKCS12").apply { FakeMail::class.java.getResourceAsStream("/tls-test.p12")!!.let { load(it, "changeit".toCharArray()) } }
            val kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply { init(ks, "changeit".toCharArray()) }
            return SSLContext.getInstance("TLS").apply { init(kmf.keyManagers, null, null) }
        }
    }
}

class MailTest {
    init { Discovery.rate = RateLimiter(0) }

    @Test fun smtpWithStarttlsIsUpgradedAndTheCertificateIsRead() {
        FakeMail({ read, write, upgrade ->
            write("220 mail.test ESMTP ready"); read()                    // EHLO
            write("250-mail.test"); write("250-STARTTLS"); write("250 AUTH PLAIN LOGIN")
            read()                                                        // STARTTLS
            write("220 go ahead"); val (r2, w2) = upgrade()
            r2(); w2("250-mail.test"); w2("250 AUTH PLAIN")                // EHLO again
            r2()
        }).use { m ->
            val out = Discovery.mail("127.0.0.1", "smtp", m.port, "starttls")
            assertTrue(out.contains("greeting: 220 mail.test ESMTP ready"), out); assertTrue(out.contains("capabilities: STARTTLS, AUTH PLAIN LOGIN"), out)
            assertTrue(out.contains("upgraded to TLS with STARTTLS") && out.contains("capabilities after TLS: AUTH PLAIN"), out)
            assertTrue(out.contains("CN=blade.test") && out.contains("trust: NOT trusted"), out)
            assertTrue(out.contains("login methods: AUTH PLAIN"), out)
        }
    }

    @Test fun smtpWithoutStarttlsIsReportedAsUnencrypted() {
        FakeMail({ read, write, _ -> write("220 plain.test"); read(); write("250-plain.test"); write("250 SIZE 1000"); read() }).use { m ->
            val out = Discovery.mail("127.0.0.1", "smtp", m.port, "auto")
            assertTrue(out.contains("STARTTLS is not offered: this connection stays unencrypted"), out)
            val strict = FakeMail({ read, write, _ -> write("220 plain.test"); read(); write("250 plain.test"); read() }).use { s -> Discovery.mail("127.0.0.1", "smtp", s.port, "starttls") }
            assertTrue(strict.contains("STARTTLS is NOT offered"), strict)
        }
    }

    @Test fun imapAndPop3GreetingsAndCapabilities() {
        FakeMail({ read, write, _ -> write("* OK IMAP ready"); read(); write("* CAPABILITY IMAP4rev1 STARTTLS AUTH=PLAIN"); write("a1 OK done"); read() }).use { m ->
            val out = Discovery.mail("127.0.0.1", "imap", m.port, "none")
            assertTrue(out.contains("greeting: * OK IMAP ready") && out.contains("capabilities: IMAP4rev1, STARTTLS, AUTH=PLAIN"), out)
        }
        FakeMail({ read, write, _ -> write("+OK POP3 ready"); read(); write("+OK Capability list follows"); write("USER"); write("STLS"); write("."); read() }).use { m ->
            val out = Discovery.mail("127.0.0.1", "pop3", m.port, "none")
            assertTrue(out.contains("greeting: +OK POP3 ready") && out.contains("capabilities: USER, STLS"), out)
        }
    }

    @Test fun implicitTlsPortsStartEncrypted() {
        FakeMail({ read, write, _ -> write("220 tls.test"); read(); write("250 tls.test"); read() }, implicitTls = true).use { m ->
            val out = Discovery.mail("127.0.0.1", "smtp", m.port, "tls")
            assertTrue(out.contains("TLS from the first byte") && out.contains("CN=blade.test"), out)
        }
    }

    @Test fun refusesBadInput() {
        assertFailsWith<ToolRefusal> { Discovery.mail("127.0.0.1", "ftp", 0, "auto") }
        assertFailsWith<ToolRefusal> { Discovery.mail("127.0.0.1", "smtp", 0, "weird") }
        assertFailsWith<ToolRefusal> { Discovery.mail("smtp://example.com", "smtp", 0, "auto") }
        assertFailsWith<ToolRefusal> { Discovery.mail("127.0.0.1", "smtp", 70000, "auto") }
    }
}

class LanScanTest {
    init { Discovery.rate = RateLimiter(0) }

    @Test fun rangesAreLocalAndAtMost256Addresses() {
        assertEquals(254, Policy.localRange("192.168.1.0/24").size)
        assertEquals("192.168.1.1", Policy.localRange("192.168.1.77/24").first().hostAddress)
        assertEquals(listOf("10.0.0.5"), Policy.localRange("10.0.0.5").map { it.hostAddress })
        assertEquals(2, Policy.localRange("10.0.0.0/30").size)
        for (bad in listOf("8.8.8.0/24", "192.168.0.0/16", "10.0.0.0/8", "127.0.0.1", "192.168.1.0/x", "1.2.3.4/5/6", "garbage", "::1")) assertFailsWith<ToolRefusal>(bad) { Policy.localRange(bad) }
    }

    @Test fun scanListsOnlyAddressesThatAnswer() {
        val out = Discovery.lanScan("169.254.77.0/30", "80", { emptyList() })
        assertTrue(out.startsWith("scanned 2 addresses (169.254.77.0/30) on ports 80: 0 answered"), out)
        assertFailsWith<ToolRefusal> { Discovery.lanScan("8.8.8.0/24", "80") }
        assertFailsWith<ToolRefusal> { Discovery.lanScan("", "80", { emptyList() }) }
        assertEquals("scanned 2 addresses (10.255.255.0/30) on ports 22,80,443,445: 0 answered", Discovery.lanScan("", "", { listOf("10.255.255.0/30") }))
    }

    @Test fun theDispatcherKnowsTheNewTools() {
        for (id in listOf("native-whois", "native-mail-test", "native-lan-scan")) assertTrue(id in NativeTools.IDS)
        assertFailsWith<ToolRefusal> { NativeTools.run("native-lan-scan", "1.1.1.0/24", JSONObject()) }
    }
}

class MdnsTest {
    @Test fun typesAreValidated() {
        assertEquals(Mdns.COMMON, Mdns.types(""))
        assertEquals(listOf("_http._tcp"), Mdns.types(" _HTTP._tcp.local. "))
        for (bad in listOf("http", "_x", "_x._ftp", "_a b._tcp", "example.com", "_http._tcp; rm")) assertFailsWith<ToolRefusal>(bad) { Mdns.types(bad) }
    }

    @Test fun formatsFindingsAndNothing() {
        assertTrue(Mdns.format(emptyList(), listOf("_http._tcp"), 3).contains("nothing answered"))
        val text = Mdns.format(
            listOf(FoundService("Printer", "_ipp._tcp", "192.168.1.5", 631, mapOf("rp" to "ipp/print", "ty" to "Acme")), FoundService("Web", "_http._tcp", null, 80)),
            Mdns.COMMON, 3,
        )
        assertTrue(text.startsWith("Looked for 16 common service types for 3 s: 2 found"))
        assertTrue(text.contains("Printer  _ipp._tcp  192.168.1.5:631"))
        assertTrue(text.contains("rp=ipp/print  ty=Acme"))
        assertTrue(text.contains("Web  _http._tcp  port 80"))
    }

    @Test fun runsTheInstalledBrowserAndClampsTime() {
        var seen = 0
        Mdns.rate = RateLimiter(minGapMillis = 0)
        Mdns.browser = ServiceBrowser { _, secs -> seen = secs; listOf(FoundService("Mac", "_ssh._tcp", "10.0.0.2", 22)) }
        try {
            assertTrue(Mdns.browse("_ssh._tcp", 99).contains("Mac  _ssh._tcp  10.0.0.2:22"))
            assertEquals(8, seen)
        } finally { Mdns.browser = null; Mdns.rate = RateLimiter() }
    }

    @Test fun saysSoWhenThereIsNoBrowser() {
        Mdns.rate = RateLimiter(minGapMillis = 0); Mdns.browser = null
        try { assertFailsWith<ToolRefusal> { Mdns.browse("", 3) } } finally { Mdns.rate = RateLimiter() }
    }
}

class SitePackParityTest {
    @Test fun androidIdsMatchTheSitePackMinusAppleOnlyTools() {
        val js = java.io.File("../../src/tools/native.js").readText()
        val found = js.split("{\n    ...base").drop(1).filter { !it.contains("platforms: ['apple']") }
            .mapNotNull { Regex("id: '(native-[a-z0-9-]+)'").find(it)?.groupValues?.get(1) }.toSet()
        // `native-fetch` is the shell's page fetch for the web tools (src/core/webinput.js), not a tool on the list. The Apple app has the same exception.
        assertEquals(found + NativeTools.FETCH, NativeTools.IDS)
    }
}

class FoldersTest {
    private fun folder(files: Map<String, ByteArray>): java.io.File {
        val root = java.nio.file.Files.createTempDirectory("blade-dup").toFile()
        for ((p, d) in files) { val f = java.io.File(root, p); f.parentFile.mkdirs(); f.writeBytes(d) }
        return root
    }
    private fun run(root: java.io.File, minKb: Int = 0, maxFiles: Int = 1000): String =
        Folders.findDuplicates(DirSource(root), minKb * 1024L, maxFiles, 60_000)

    @Test fun findsIdenticalFilesAndIgnoresLookAlikes() {
        val big = ByteArray(300_000) { 7 }
        val tail = big.copyOf().also { it[299_999] = 8 }   // same size and first 64 KB, different content
        val root = folder(mapOf(
            "a/photo.jpg" to big, "b/copy of photo.jpg" to big, "c/deep/photo again.jpg" to big, "d/lookalike.bin" to tail,
            "notes.txt" to "hello hello".toByteArray(), "x/notes copy.txt" to "hello hello".toByteArray(),
            "unique.txt" to "only me".toByteArray(), ".hidden/skip.bin" to big,
        ))
        try {
            val out = run(root)
            assertTrue(out.contains("2 sets of identical files"), out)
            assertTrue(out.contains("3 copies") && out.contains("a/photo.jpg") && out.contains("b/copy of photo.jpg") && out.contains("c/deep/photo again.jpg"))
            assertTrue(out.contains("2 copies") && out.contains("notes.txt") && out.contains("x/notes copy.txt"))
            assertTrue(!out.contains("lookalike") && !out.contains("unique.txt") && !out.contains("skip.bin"))
            assertTrue(out.endsWith("Nothing was changed or deleted."))
            assertTrue(java.io.File(root, "b/copy of photo.jpg").exists())
        } finally { root.deleteRecursively() }
    }

    @Test fun minimumSizeSkipsSmallFiles() {
        val root = folder(mapOf("a.txt" to "same".toByteArray(), "b.txt" to "same".toByteArray()))
        try { assertTrue(run(root, minKb = 1).contains("0 sets of identical files")) } finally { root.deleteRecursively() }
    }

    @Test fun partialAnswerWhenTheFolderIsTooBig() {
        val root = folder((0 until 20).associate { "f$it.txt" to "x$it".toByteArray() })
        try { assertTrue(run(root, maxFiles = 5).contains("too big to finish")) } finally { root.deleteRecursively() }
    }

    @Test fun cancelledOrMissingPickerIsAFriendlyRefusal() {
        Folders.rate = RateLimiter(minGapMillis = 0)
        try {
            Folders.picker = null
            assertFailsWith<ToolRefusal> { Folders.duplicates(1) }
            Folders.picker = FolderPicker { null }
            assertFailsWith<ToolRefusal> { Folders.duplicates(1) }
        } finally { Folders.picker = null; Folders.rate = RateLimiter() }
    }

    @Test fun renamePlanning() {
        val r = Folders.planRename(listOf("IMG_001.jpg", "sub/IMG_002.JPG", "readme"), Folders.RenameRules(find = "IMG", replace = "Holiday", prefix = "2026-", suffix = "-final"))
        assertEquals(listOf("2026-Holiday_001-final.jpg", "2026-readme-final", "sub/2026-Holiday_002-final.JPG").sorted(), r.moves.map { it.second })
        assertEquals(listOf("a/001-x.txt", "a/002-y.txt", "b/001-z.txt"), Folders.planRename(listOf("a/x.txt", "a/y.txt", "b/z.txt"), Folders.RenameRules(number = true)).moves.map { it.second })
        val clash = Folders.planRename(listOf("a.txt", "b.txt", "c.txt", "bb.txt"), Folders.RenameRules(find = "a", replace = "b"))
        assertTrue(clash.skipped.any { it.first == "a.txt" && it.second.contains("already exists") })
        val slash = Folders.planRename(listOf("a.txt"), Folders.RenameRules(find = "a", replace = "x/y"))
        assertTrue(slash.moves.isEmpty() && slash.skipped.size == 1)
        assertEquals(listOf("PHOTO.JPG"), Folders.planRename(listOf("Photo.JPG", "ALREADY.txt"), Folders.RenameRules(caseMode = "upper")).moves.map { it.second })
    }

    @Test fun previewChangesNothingApplyRenames() {
        val root = folder(mapOf("one.txt" to "1".toByteArray(), "two.txt" to "2".toByteArray(), "sub/three.txt" to "3".toByteArray()))
        try {
            val preview = Folders.renameFiles(DirSource(root), Folders.RenameRules(prefix = "new-"))
            assertTrue(preview.contains("3 of 3 files would be renamed") && preview.contains("Nothing has been changed"))
            assertTrue(java.io.File(root, "one.txt").exists())
            val done = Folders.renameFiles(DirSource(root), Folders.RenameRules(prefix = "new-", apply = true))
            assertTrue(done.contains("Renamed 3 of 3") && done.contains("To undo"))
            assertTrue(java.io.File(root, "new-one.txt").exists() && java.io.File(root, "sub/new-three.txt").exists() && !java.io.File(root, "one.txt").exists())
            assertEquals("2", java.io.File(root, "new-two.txt").readText())
        } finally { root.deleteRecursively() }
    }

    @Test fun caseOnlyRenameAppliesOnDisk() {
        val root = folder(mapOf("photo.txt" to "p".toByteArray()))
        try {
            Folders.renameFiles(DirSource(root), Folders.RenameRules(caseMode = "upper", apply = true))
            assertEquals(listOf("PHOTO.txt"), root.list()!!.toList())
        } finally { root.deleteRecursively() }
    }

    @Test fun noChangesChosenIsRefused() {
        Folders.rate = RateLimiter(minGapMillis = 0)
        try { Folders.picker = FolderPicker { null }; assertFailsWith<ToolRefusal> { Folders.rename(Folders.RenameRules()) } } finally { Folders.picker = null; Folders.rate = RateLimiter() }
    }

    @Test fun batchConvertWritesIntoAFolderAndLeavesOriginals() {
        val root = folder(mapOf("a.mp4" to ByteArray(5000) { 1 }, "trip/b.mov" to ByteArray(3000) { 2 }, "song.mp3" to ByteArray(100), "notes.txt" to ByteArray(10)))
        val calls = mutableListOf<String>()
        val conv = MediaConverter { src, f, out, preset -> calls += "${f.path}:$preset"; out.writeBytes(src.open(f).use { it.readBytes() }.copyOf(1000)) }
        val preset = Folders.PRESETS.first { it.id == "h264-720" }
        try {
            val out = Folders.transcodeFiles(DirSource(root), preset, false, conv, 60_000)
            assertTrue(out.contains("Converted 2 of 2 files") && out.contains("Your original files were not changed."), out)
            assertEquals(listOf("a.mp4:h264-720", "trip/b.mov:h264-720"), calls)
            assertTrue(java.io.File(root, "Blade converted/a.mp4").exists() && java.io.File(root, "Blade converted/trip/b.mp4").exists())
            assertEquals(5000, java.io.File(root, "a.mp4").length())
            // A second run skips what is done and never reads its own output folder.
            val again = Folders.transcodeFiles(DirSource(root), preset, false, conv, 60_000)
            assertTrue(again.contains("Converted 0 of 2 files") && again.contains("already converted"), again)
            assertEquals(2, calls.size)
        } finally { root.deleteRecursively() }
    }

    @Test fun batchConvertReportsFailuresAndAudioTakesAudioFiles() {
        val root = folder(mapOf("a.mp4" to ByteArray(50), "song.mp3" to ByteArray(50)))
        try {
            val bad = MediaConverter { _, f, o, _ -> if (f.path == "a.mp4") throw java.io.IOException("no encoder") else o.writeBytes(ByteArray(7)) }
            val out = Folders.transcodeFiles(DirSource(root), Folders.PRESETS.first { it.id == "audio-m4a" }, false, bad, 60_000)
            assertTrue(out.contains("Failed 1") && out.contains("a.mp4: failed (no encoder)") && out.contains("Converted 1 of 2"), out)
            assertTrue(!java.io.File(root, "Blade converted/a.m4a").exists())
            val videoOnly = Folders.transcodeFiles(DirSource(root), Folders.PRESETS.first { it.id == "h264-720" }, false, MediaConverter { _, _, o, _ -> o.writeBytes(ByteArray(9)) }, 60_000)
            assertTrue(videoOnly.contains("Converted 1 of 1") && !videoOnly.contains("song.mp3"))
        } finally { root.deleteRecursively() }
    }

    @Test fun batchConvertRefusals() {
        Folders.rate = RateLimiter(minGapMillis = 0)
        try {
            assertFailsWith<ToolRefusal> { Folders.transcode("nope", false) }
            Folders.converter = null; Folders.picker = FolderPicker { null }
            assertFailsWith<ToolRefusal> { Folders.transcode("h264-720", false) }
            Folders.converter = MediaConverter { _, _, _, _ -> }
            assertFailsWith<ToolRefusal> { Folders.transcode("h264-720", false) }   // picker cancelled
            val empty = java.nio.file.Files.createTempDirectory("blade-empty").toFile()
            Folders.picker = FolderPicker { DirSource(empty) }
            assertFailsWith<ToolRefusal> { Folders.transcode("h264-720", false) }   // no video files
            empty.deleteRecursively()
        } finally { Folders.picker = null; Folders.converter = null; Folders.rate = RateLimiter() }
    }

    @Test fun recognitionLanguages() {
        assertEquals("eng+deu", Folders.tessLanguages("", "de"))
        assertEquals("eng", Folders.tessLanguages("", "xx"))
        assertEquals("eng+deu+fra+jpn+chi_sim", Folders.tessLanguages("en-US, de-DE fr_FR+ja zh-Hans", "de"))
        assertFailsWith<ToolRefusal> { Folders.tessLanguages("tlh", "en") }
    }

    @Test fun recognitionReadsEveryImageAndReportsTheRest() {
        val root = folder(mapOf("a.png" to ByteArray(10), "sub/b.jpg" to ByteArray(10), "c.png" to ByteArray(10), "d.png" to ByteArray(10), "notes.txt" to ByteArray(5)))
        try {
            val fake = TextRecognizer { _, f, langs -> when (f.path) { "a.png" -> "HELLO $langs"; "sub/b.jpg" -> "  "; "c.png" -> null; else -> throw IllegalStateException("boom") } }
            val out = Folders.recognizeFolder(DirSource(root), "eng", fake, 60_000)
            assertTrue(out.startsWith("Read 4 images"), out)
            assertTrue(out.contains("text found in 1") && out.contains("2 could not be read"), out)
            assertTrue(out.contains("== a.png ==\nHELLO eng") && out.contains("(no text found)") && out.contains("(could not be read)"), out)
            assertTrue(!out.contains("notes.txt"))
        } finally { root.deleteRecursively() }
    }

    @Test fun recognitionRefusals() {
        Folders.rate = RateLimiter(minGapMillis = 0)
        try {
            Folders.recognizer = null; Folders.picker = FolderPicker { null }
            assertFailsWith<ToolRefusal> { Folders.ocr("") }
            Folders.recognizer = TextRecognizer { _, _, _ -> "" }
            assertFailsWith<ToolRefusal> { Folders.ocr("") }          // picker cancelled
            assertFailsWith<ToolRefusal> { Folders.ocr("tlh") }       // unknown language
            val empty = java.nio.file.Files.createTempDirectory("blade-empty").toFile()
            Folders.picker = FolderPicker { DirSource(empty) }
            assertFailsWith<ToolRefusal> { Folders.ocr("en") }        // no images
            empty.deleteRecursively()
        } finally { Folders.picker = null; Folders.recognizer = null; Folders.rate = RateLimiter() }
    }
}
