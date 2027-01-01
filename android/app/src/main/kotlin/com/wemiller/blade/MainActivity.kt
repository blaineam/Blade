package com.wemiller.blade

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.JsResult
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.net.toUri
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.wemiller.blade.bridge.BladeOrigin
import com.wemiller.blade.bridge.BridgeDispatcher
import com.wemiller.blade.licence.PlanList
import com.wemiller.blade.licence.PlansResult
import com.wemiller.blade.ui.AppState
import com.wemiller.blade.ui.BladeApp
import com.wemiller.blade.ui.Catalog
import com.wemiller.blade.ui.Dest
import com.wemiller.blade.ui.Engine
import com.wemiller.blade.ui.Host
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private var keyPrompt by mutableStateOf<CompletableDeferred<String?>?>(null)
    /** A key from a link that would overwrite a working one, waiting for the person's answer. */
    private var replacementKey by mutableStateOf<String?>(null)
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingSave: Pair<ByteArray, CompletableDeferred<Boolean>>? = null
    /** The hidden engine: the bundled site in a web view nobody sees. Every visible screen is native Compose (see ui/). */
    private lateinit var webView: WebView
    private lateinit var engine: Engine
    private lateinit var state: AppState
    private lateinit var entitlements: DirectEntitlements
    private var webViewSupported = true
    /** Debug builds only: a plan list handed over by a UI test, so the plans screen can be tested on an emulator without a network. */
    private var testPlans: String? = null

    private val fileChooser = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data))
        fileCallback = null
    }

    private val createDocument = registerForActivityResult(ActivityResultContracts.CreateDocument("*/*")) { uri ->
        android.util.Log.i("Blade", "save dialog returned $uri, pending=${pendingSave != null}, instance=${System.identityHashCode(this)}")
        val (bytes, done) = pendingSave ?: return@registerForActivityResult
        pendingSave = null
        if (uri == null) { done.complete(false); return@registerForActivityResult }
        val ok = runCatching { contentResolver.openOutputStream(uri)?.use { it.write(bytes) } != null }
            .onFailure { android.util.Log.w("Blade", "save failed", it) }.getOrDefault(false)
        android.util.Log.i("Blade", "save to $uri: $ok (${bytes.size} bytes)")
        done.complete(ok)
    }

    private var pendingFolder: CompletableDeferred<Uri?>? = null
    private val openTree = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        pendingFolder?.complete(uri); pendingFolder = null
    }

    /** The folder tools ask for a folder here: the system picker, read access only, nothing kept after the run. Called off the main thread. */
    private fun pickFolder(): com.wemiller.blade.nativetools.FolderSource? {
        val tree = kotlinx.coroutines.runBlocking {
            val done = CompletableDeferred<Uri?>()
            kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) { pendingFolder = done; openTree.launch(null) }
            done.await()
        } ?: return null
        val doc = android.provider.DocumentsContract.buildDocumentUriUsingTree(tree, android.provider.DocumentsContract.getTreeDocumentId(tree))
        val name = contentResolver.query(doc, arrayOf(android.provider.DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)
            ?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "the folder"
        return SafFolder(applicationContext, tree, name)
    }

    /** Off the main thread, at most every few hours, and never changes access when it fails. */
    private fun syncLicence(keyCsv: String) {
        val sync = com.wemiller.blade.licence.LicenceSync(BuildConfig.LICENSING_URL, com.wemiller.blade.licence.LicenceFormat.parsePublicKeys(keyCsv))
        lifecycleScope.launch(kotlinx.coroutines.Dispatchers.IO) { entitlements.syncLicence(sync) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        android.util.Log.i("Blade", "onCreate instance=${System.identityHashCode(this)} restored=${savedInstanceState != null}")
        webViewSupported = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        val debug = BuildConfig.DEBUG
        val keys = listOf(BuildConfig.LICENCE_KEYS, if (debug) BuildConfig.DEBUG_LICENCE_KEY else "").filter { it.isNotEmpty() }.joinToString(",")
        val store = LicenceStore(this)
        val flags = if (debug) DirectEntitlements.DebugFlags(
            proUnlocked = intent.getBooleanExtra("pro_unlocked", false), freshInstall = intent.getBooleanExtra("fresh_install", false),
        ) else DirectEntitlements.DebugFlags()
        if (debug) testPlans = intent.getStringExtra("test_plans")
        com.wemiller.blade.nativetools.Mdns.browser = NsdBrowser(applicationContext)
        com.wemiller.blade.nativetools.Folders.converter = Media3Converter(applicationContext)
        com.wemiller.blade.nativetools.Folders.recognizer = TesseractRecognizer(applicationContext)
        com.wemiller.blade.nativetools.ImageTools.io = BitmapImageIo()
        com.wemiller.blade.nativetools.ImageTools.subjectModel = OrtSubjectModel(applicationContext)
        com.wemiller.blade.nativetools.Folders.picker = com.wemiller.blade.nativetools.FolderPicker { pickFolder() }
        entitlements = DirectEntitlements(
            store = store, publicKeyCsv = keys, buyUrl = BuildConfig.BUY_URL,
            askForKey = ::askForKey, openBuyPage = ::openExternal, saveFile = ::saveFile,
            strings = DirectEntitlements.Strings(getString(R.string.key_invalid), getString(R.string.key_revoked), getString(R.string.buy_unavailable), getString(R.string.pro_required), getString(R.string.fetch_needs_pro)),
            debug = flags,
        )
        webView = createWebView()
        engine = Engine(webView)
        syncLicence(keys)
        val startTool = if (debug) intent.getStringExtra("start_tool") else null
        state = AppState(this, Catalog.load(assets), isPro(), startTool, offersEnabled = !BuildConfig.DEBUG)
        val host = Host(engine, ::saveFile, ::loadPlans, ::buy, ::haveKey)
        setContent {
            MaterialTheme(colorScheme = darkColorScheme()) {
                Box(Modifier.fillMaxSize()) {
                    if (webViewSupported) {
                        BladeApp(state, host)
                        // One pixel, nothing drawn: the engine only needs to live in a window to run.
                        AndroidView(factory = { webView }, modifier = Modifier.size(1.dp))
                    } else Text(stringResource(R.string.webview_old), Modifier.padding(24.dp))
                    keyPrompt?.let { KeyDialog(it) }
                    replacementKey?.let { ReplaceKeyDialog(it) }
                }
            }
        }
        if (webViewSupported) webView.loadUrl(BladeOrigin.HOME)
        handleLink(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // Debug builds only: the instrumented tests relaunch the app with new QA extras and expect a fresh start. Replacing the activity
        // instead made Android kill the run as an ANR when the old window's render thread was busy, so the live instance is reset here.
        if (BuildConfig.DEBUG && intent.action == Intent.ACTION_MAIN && webViewSupported) {
            entitlements.debug = DirectEntitlements.DebugFlags(
                proUnlocked = intent.getBooleanExtra("pro_unlocked", false), freshInstall = intent.getBooleanExtra("fresh_install", false),
            )
            entitlements.forgetSessionKey()
            testPlans = intent.getStringExtra("test_plans"); state.plans = null
            replacementKey = null
            state.stack.clear(); state.stack += Dest.Home
            state.search = ""; state.showPlans = false
            intent.getStringExtra("start_tool")?.let { id -> if (state.catalog.tool(id) != null) state.open(Dest.Tool(id)) }
            refreshPro()
            return
        }
        handleLink(intent)
    }

    /** `blade://license?key=BLD1.…` from the claim page, and `blade://tool/<id>` from launcher shortcuts. */
    private fun handleLink(intent: Intent?) {
        val uri = intent?.data ?: return
        com.wemiller.blade.nativetools.DeepLinks.toolPath(uri.scheme, uri.host, uri.pathSegments)?.let { path ->
            val id = path.trim('/')
            if (webViewSupported && state.catalog.tool(id) != null) state.open(Dest.Tool(id))
            return
        }
        if (uri.scheme != "blade" || uri.host != "license") return
        val key = uri.getQueryParameter("key") ?: return
        if (entitlements.replacesWorkingKey(key)) replacementKey = key else takeLinkKey(key)
    }

    private fun takeLinkKey(key: String) {
        val error = entitlements.accept(key)
        Toast.makeText(this, error ?: getString(R.string.key_ok), Toast.LENGTH_LONG).show()
        if (error == null) { state.showPlans = false; refreshPro() }
    }

    private fun isPro(): Boolean = kotlinx.coroutines.runBlocking { com.wemiller.blade.bridge.ProductId.PRO in entitlements.owned() }

    /** Reads the licence again; when Pro changed, the engine starts over so its own Pro check agrees. */
    private fun refreshPro() {
        val now = isPro()
        if (now != state.isPro) { state.isPro = now; engine.reload() }
    }

    /** The plans and prices, asked from the licensing service every time the plans screen opens. */
    private suspend fun loadPlans(): PlansResult = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
        testPlans?.let { json -> PlanList.parse(json).let { if (it.isEmpty()) PlansResult.Unavailable else PlansResult.Loaded(it) } }
            ?: PlanList(BuildConfig.LICENSING_URL).fetch()
    }

    /** Buying happens on the buy page in the browser, in the app's language and with the chosen plan already picked there. */
    private fun buy(planId: String?) {
        if (BuildConfig.BUY_URL.isEmpty()) Toast.makeText(this, R.string.buy_unavailable, Toast.LENGTH_SHORT).show()
        else openExternal(PlanList.buyPage(BuildConfig.BUY_URL, Catalog.webLanguage(resources.configuration.locales[0]), planId))
    }

    private fun haveKey() {
        lifecycleScope.launch {
            val key = askForKey() ?: return@launch
            val error = entitlements.accept(key)
            Toast.makeText(this@MainActivity, error ?: getString(R.string.key_ok), Toast.LENGTH_LONG).show()
            if (error == null) { state.showPlans = false; refreshPro() }
        }
    }

    private suspend fun askForKey(): String? {
        val deferred = CompletableDeferred<String?>()
        keyPrompt = deferred
        return try { deferred.await() } finally { keyPrompt = null }
    }

    private suspend fun saveFile(name: String, mime: String, bytes: ByteArray) {
        val done = CompletableDeferred<Boolean>()
        pendingSave = bytes to done
        createDocument.launch(name.ifBlank { "download" })
        val ok = done.await()
        Toast.makeText(this, if (ok) R.string.save_done else R.string.save_failed, Toast.LENGTH_SHORT).show()
        @Suppress("UNUSED_VARIABLE") val unused = mime
    }

    private fun openExternal(url: String) {
        try { startActivity(Intent(Intent.ACTION_VIEW, url.toUri()).addCategory(Intent.CATEGORY_BROWSABLE)) } catch (_: ActivityNotFoundException) { /* no handler */ }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): WebView {
        val view = WebView(this)
        view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        view.setBackgroundColor(0xFF0B0E14.toInt())
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        val loader = WebViewAssetLoader.Builder().setHttpAllowed(false).addPathHandler("/", SitePathHandler(assets)).build()
        view.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if (url.host == BladeOrigin.HOST && url.scheme == "https") return false
                if (url.scheme in setOf("blob", "data", "about")) return false
                if (url.scheme in setOf("http", "https", "mailto")) openExternal(url.toString())
                return true
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                view.loadUrl(BladeOrigin.HOME)
                return true
            }
        }
        view.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(webView: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                return try { fileChooser.launch(params.createIntent()); true } catch (_: ActivityNotFoundException) { fileCallback = null; false }
            }

            override fun onJsAlert(view: WebView, url: String, message: String, result: JsResult): Boolean {
                AlertDialog.Builder(this@MainActivity).setMessage(message).setCancelable(false)
                    .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm() }.show()
                return true
            }

            override fun onJsConfirm(view: WebView, url: String, message: String, result: JsResult): Boolean {
                AlertDialog.Builder(this@MainActivity).setMessage(message).setCancelable(false)
                    .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm() }
                    .setNegativeButton(android.R.string.cancel) { _, _ -> result.cancel() }.show()
                return true
            }

            override fun onConsoleMessage(message: ConsoleMessage): Boolean = true
        }
        if (webViewSupported) installBridge(view)
        return view
    }

    private fun installBridge(view: WebView) {
        val dispatcher = BridgeDispatcher(entitlements)
        val origins = setOf(BladeOrigin.ORIGIN)
        // Both features were checked in onCreate; without them the site is never loaded (the update message shows).
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(view, NativeScript.source, origins)
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(view, NativeScript.LISTENER, origins) { _, message: WebMessageCompat, sourceOrigin, isMainFrame, reply ->
                val text = message.data ?: return@addWebMessageListener
                val origin = "${sourceOrigin.scheme}://${sourceOrigin.authority}"
                lifecycleScope.launch {
                    val (id, result) = dispatcher.handle(text, origin, isMainFrame)
                    if (id >= 0) reply.postMessage(BridgeDispatcher.reply(id, result))
                }
            }
        }
    }

    override fun onDestroy() {
        if (this::webView.isInitialized) { (webView.parent as? ViewGroup)?.removeView(webView); webView.destroy() }
        super.onDestroy()
    }

    @androidx.compose.runtime.Composable
    private fun ReplaceKeyDialog(key: String) {
        AlertDialog(
            onDismissRequest = { replacementKey = null },
            title = { Text(stringResource(R.string.key_replace_title)) },
            text = { Text(stringResource(R.string.key_replace_text)) },
            confirmButton = { TextButton(onClick = { replacementKey = null; takeLinkKey(key) }) { Text(stringResource(R.string.key_replace)) } },
            dismissButton = { TextButton(onClick = { replacementKey = null }) { Text(stringResource(R.string.key_keep)) } },
        )
    }

    @androidx.compose.runtime.Composable
    private fun KeyDialog(deferred: CompletableDeferred<String?>) {
        var text by rememberSaveable { mutableStateOf("") }
        val context = LocalContext.current
        AlertDialog(
            onDismissRequest = { deferred.complete(null) },
            title = { Text(stringResource(R.string.key_title)) },
            text = {
                Column {
                    OutlinedTextField(value = text, onValueChange = { text = it }, label = { Text(stringResource(R.string.key_hint)) }, singleLine = false)
                    Row { TextButton(onClick = { text = pasted(context) }) { Text(stringResource(R.string.key_paste)) } }
                }
            },
            confirmButton = { TextButton(onClick = { deferred.complete(text) }) { Text(stringResource(R.string.key_unlock)) } },
            dismissButton = { TextButton(onClick = { deferred.complete(null) }) { Text(stringResource(R.string.key_cancel)) } },
        )
    }

    private fun pasted(context: Context): String {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        return clipboard.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty()
    }
}
