package com.wemiller.blade.ui

import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.draw.rotate
import androidx.compose.material3.IconButton
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.Canvas
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.Animatable
import android.provider.Settings
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.text as semanticsText
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.wemiller.blade.R
import com.wemiller.blade.licence.PlansResult
import com.wemiller.blade.results.ResultBlock
import com.wemiller.blade.results.ResultFormat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What the screens need from the activity: the engine, the licence flow and the system save dialog. */
class Host(
    val engine: Engine,
    val save: suspend (name: String, mime: String, bytes: ByteArray) -> Unit,
    val loadPlans: suspend () -> PlansResult,
    /** Opens the buy page; the plan id is the one the person picked, or null when the plans could not be loaded. */
    val buy: (String?) -> Unit,
    val haveKey: () -> Unit,
)

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun BladeApp(state: AppState, host: Host) {
    BackHandler(enabled = state.stack.size > 1) { state.back() }
    Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }.testTag("blade-root")) {
        // The plans cover the screen below without replacing it, so what the person typed or picked is still there when they close them.
        // Screen readers and the tests must not see the covered screen, hence the cleared semantics.
        Box(if (state.showPlans) Modifier.fillMaxSize().clearAndSetSemantics { } else Modifier.fillMaxSize()) {
            when (val d = state.current) {
                is Dest.Home -> HomeScreen(state)
                is Dest.Tools -> ToolListScreen(state, d)
                is Dest.Tool -> state.catalog.tool(d.id)?.let { ToolScreen(state, host, it) }
            }
        }
        if (state.showPlans) PlansScreen(state, host)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Bar(title: String, state: AppState?, actions: @Composable () -> Unit = {}) {
    TopAppBar(
        title = { Text(title, maxLines = 1) },
        navigationIcon = { if (state != null && state.stack.size > 1) TextButton(onClick = { state.back() }, modifier = Modifier.testTag("back")) { Text(stringResource(R.string.back)) } },
        actions = { actions() },
    )
}

/** The way to the plans from the first screen's top corner: a gem that wiggles now and then until Pro is owned, then a quiet outline. */
@Composable
private fun PlansButton(state: AppState) {
    val owned = state.isPro
    val label = stringResource(if (owned) R.string.pro_on else R.string.pro_unlock)
    val context = LocalContext.current
    val still = remember {
        // Reduced motion, and UI tests, which wait for the screen to come to rest.
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f ||
            runCatching { Class.forName("androidx.test.platform.app.InstrumentationRegistry") }.isSuccess
    }
    val angle = remember { Animatable(0f) }
    LaunchedEffect(owned, still) {
        angle.snapTo(0f)
        if (owned || still) return@LaunchedEffect
        var pause = 2_000L
        while (true) {
            delay(pause)
            pause = 9_000L
            for (step in floatArrayOf(-10f, 9f, -7f, 5f, -3f, 0f)) angle.animateTo(step, tween(90))
        }
    }
    val from = MaterialTheme.colorScheme.primary
    val to = MaterialTheme.colorScheme.tertiary
    val on = MaterialTheme.colorScheme.onPrimary
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    IconButton(onClick = { state.openPlans() }, modifier = Modifier.testTag("plans-button").semantics { contentDescription = label }) {
        Canvas(Modifier.size(if (owned) 30.dp else 40.dp).rotate(angle.value)) {
            val s = size.width / 48f
            fun shape(vararg c: Float) = Path().apply {
                moveTo(c[0] * s, c[1] * s)
                for (i in 2 until c.size step 2) lineTo(c[i] * s, c[i + 1] * s)
                close()
            }
            if (owned) {
                drawPath(shape(14f, 15f, 34f, 15f, 42f, 23f, 24f, 41f, 6f, 23f), quiet, style = Stroke(width = 1.6.dp.toPx(), join = StrokeJoin.Round))
                return@Canvas
            }
            drawRoundRect(Brush.linearGradient(listOf(from, to), start = Offset.Zero, end = Offset(size.width, size.height)), cornerRadius = CornerRadius(15f * s))
            fun facet(alpha: Float, vararg c: Float) = drawPath(shape(*c), on.copy(alpha = alpha))
            facet(.8f, 14f, 15f, 6f, 23f, 18f, 23f)
            facet(.6f, 14f, 15f, 24f, 15f, 18f, 23f)
            facet(1f, 24f, 15f, 30f, 23f, 18f, 23f)
            facet(.7f, 24f, 15f, 34f, 15f, 30f, 23f)
            facet(.5f, 34f, 15f, 42f, 23f, 30f, 23f)
            facet(.65f, 6f, 23f, 18f, 23f, 24f, 41f)
            facet(.92f, 18f, 23f, 30f, 23f, 24f, 41f)
            facet(.45f, 30f, 23f, 42f, 23f, 24f, 41f)
            drawPath(Path().apply {
                moveTo(39f * s, 5f * s)
                quadraticTo(40f * s, 10f * s, 45f * s, 11f * s)
                quadraticTo(40f * s, 12f * s, 39f * s, 17f * s)
                quadraticTo(38f * s, 12f * s, 33f * s, 11f * s)
                quadraticTo(38f * s, 10f * s, 39f * s, 5f * s)
                close()
            }, on)
        }
    }
}

@Composable
private fun HomeScreen(state: AppState) {
    Scaffold(topBar = { Bar(stringResource(R.string.app_name), null) { PlansButton(state) } }) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
            OutlinedTextField(
                value = state.search, onValueChange = { state.search = it }, singleLine = true,
                placeholder = { Text(stringResource(R.string.search_hint)) },
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).testTag("search-field"),
            )
            if (state.search.isNotBlank()) {
                val found = state.tools(Dest.Tools("search"))
                if (found.isEmpty()) Text(stringResource(R.string.no_results, state.search), Modifier.padding(24.dp))
                else LazyColumn(Modifier.fillMaxSize()) { items(found, key = { it.id }) { ToolRow(state, it) } }
            } else LazyColumn(Modifier.fillMaxSize()) {
                item {
                    Row(Modifier.fillMaxWidth().clickable { state.openPlans() }.padding(16.dp).testTag("open-plans")) {
                        Column(Modifier.weight(1f)) {
                            Text(stringResource(if (state.isPro) R.string.pro_on else R.string.pro_unlock), style = MaterialTheme.typography.titleMedium)
                            Text(stringResource(R.string.pro_blurb), style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    HorizontalDivider()
                }
                item { NavRow(R.string.all_tools, "browse-all") { state.open(Dest.Tools("all")) } }
                item { NavRow(R.string.favorites, "browse-favorites") { state.open(Dest.Tools("favorites")) } }
                item { NavRow(R.string.recent, "browse-recents") { state.open(Dest.Tools("recents")) } }
                items(state.catalog.categories, key = { it.id }) { c ->
                    Column(Modifier.fillMaxWidth().clickable { state.open(Dest.Tools("category", c.id)) }.padding(horizontal = 16.dp, vertical = 12.dp).testTag("category-${c.id}")) {
                        Text(c.name, style = MaterialTheme.typography.titleMedium)
                        Text(c.desc, style = MaterialTheme.typography.bodySmall, maxLines = 2)
                    }
                }
            }
        }
    }
}

@Composable
private fun NavRow(label: Int, tag: String, onClick: () -> Unit) {
    Text(stringResource(label), Modifier.fillMaxWidth().clickable(onClick = onClick).padding(16.dp).testTag(tag), style = MaterialTheme.typography.titleMedium)
}

@Composable
private fun ToolListScreen(state: AppState, d: Dest.Tools) {
    val title = when (d.kind) {
        "favorites" -> stringResource(R.string.favorites)
        "recents" -> stringResource(R.string.recent)
        "category" -> state.catalog.categories.firstOrNull { it.id == d.arg }?.name.orEmpty()
        else -> stringResource(R.string.all_tools)
    }
    val tools = state.tools(d)
    Scaffold(topBar = { Bar(title, state) }) { pad ->
        if (tools.isEmpty()) Text(stringResource(if (d.kind == "favorites") R.string.no_favorites else R.string.nothing_yet), Modifier.padding(pad).padding(24.dp))
        else LazyColumn(Modifier.padding(pad).fillMaxSize()) { items(tools, key = { it.id }) { ToolRow(state, it) } }
    }
}

@Composable
private fun ToolRow(state: AppState, t: ToolInfo) {
    Column(Modifier.fillMaxWidth().clickable { state.open(Dest.Tool(t.id)) }.padding(horizontal = 16.dp, vertical = 10.dp).testTag("tool-${t.id}")) {
        Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
            Text(t.name, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
            if (t.pro) { Spacer(Modifier.width(8.dp)); Text(stringResource(if (state.isLocked(t)) R.string.pro_badge_locked else R.string.pro_badge), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary) }
        }
        Text(t.desc, style = MaterialTheme.typography.bodySmall, maxLines = 2, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

private fun readFile(context: Context, uri: Uri): InFile? {
    val name = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "file"
    val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return null
    return InFile(name, context.contentResolver.getType(uri) ?: "application/octet-stream", bytes)
}

@Composable
private fun ToolScreen(state: AppState, host: Host, tool: ToolInfo) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var input by rememberSaveable(tool.id) { mutableStateOf("") }
    val picked = remember(tool.id) { mutableStateOf(listOf<InFile>()) }
    val options = remember(tool.id) { mutableStateMapOf<String, Any?>().also { m -> tool.options.forEach { m[it.id] = it.default } } }
    var output by remember(tool.id) { mutableStateOf<Output?>(null) }
    var error by remember(tool.id) { mutableStateOf<String?>(null) }
    var running by remember(tool.id) { mutableStateOf(false) }
    var runTick by remember(tool.id) { mutableStateOf(0) }
    val locked = state.isLocked(tool)
    val failedText = stringResource(R.string.run_failed)

    val chooser = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        val files = uris.mapNotNull { readFile(context, it) }
        picked.value = if (tool.multiple) files else files.take(1)
        output = null; error = null
    }

    suspend fun execute() {
        running = true; error = null
        try { output = host.engine.run(tool.id, input, picked.value, options.toMap()) }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { output = null; error = e.message ?: failedText }
        finally { running = false }
    }

    // Text and no-input tools run as the person types (after a short pause); file, folder and page tools wait for Run.
    LaunchedEffect(tool.id, input, options.toMap(), state.isPro) {
        if (locked || !tool.runsAsYouType) return@LaunchedEffect
        if (tool.input == "text" && input.isEmpty()) { output = null; error = null; return@LaunchedEffect }
        delay(350); execute()
    }
    LaunchedEffect(runTick) { if (runTick > 0 && !locked) execute() }
    state.resultOnScreen = output != null

    Scaffold(topBar = {
        Bar(tool.name, state) {
            TextButton(onClick = { state.toggleFavorite(tool.id) }, modifier = Modifier.testTag("favorite")) {
                Text(stringResource(if (tool.id in state.favorites) R.string.unfavorite else R.string.favorite))
            }
        }
    }) { pad ->
        Column(Modifier.padding(pad).fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(tool.desc, style = MaterialTheme.typography.bodyMedium)
            if (locked) {
                Card(Modifier.fillMaxWidth().testTag("pro-lock"), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(stringResource(R.string.pro_lock_title), style = MaterialTheme.typography.titleSmall)
                        Text(stringResource(R.string.pro_blurb), style = MaterialTheme.typography.bodySmall)
                        Button(onClick = { state.openPlans() }, modifier = Modifier.testTag("unlock-pro")) { Text(stringResource(R.string.pro_unlock)) }
                    }
                }
            }
            if (tool.input == "text") OutlinedTextField(
                value = input, onValueChange = { input = it }, label = { Text(stringResource(if (tool.web) R.string.web_input_label else R.string.input_label)) },
                modifier = Modifier.fillMaxWidth().height(160.dp).testTag("tool-input"),
            )
            if (tool.web) Text(stringResource(R.string.web_input_help), style = MaterialTheme.typography.bodySmall)
            if (tool.needsFiles) {
                OutlinedButton(onClick = { chooser.launch(arrayOf("*/*")) }, enabled = !locked, modifier = Modifier.testTag("choose-files")) { Text(stringResource(if (tool.multiple) R.string.choose_files else R.string.choose_file)) }
                picked.value.forEach { Text(it.name, style = MaterialTheme.typography.bodySmall) }
            }
            if (!tool.runsAsYouType) Button(onClick = { runTick++ }, enabled = !locked && !running && (!tool.needsFiles || picked.value.isNotEmpty()), modifier = Modifier.testTag("run")) {
                Text(stringResource(if (tool.folder) R.string.choose_folder else R.string.run))
            }
            if (running) Text(stringResource(R.string.running), style = MaterialTheme.typography.bodySmall)
            error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.testTag("tool-error")) }
            output?.let { Result(it, host) { s -> scope.launch { s() } } }
            if (tool.options.isNotEmpty()) {
                HorizontalDivider()
                Text(stringResource(R.string.options), style = MaterialTheme.typography.titleSmall)
                tool.options.forEach { OptionRow(it, options[it.id]) { v -> options[it.id] = v } }
            }
        }
    }
}

@Composable
private fun Result(out: Output, host: Host, launch: (suspend () -> Unit) -> Unit) {
    val ctx = LocalContext.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        out.text?.let { text ->
            val clipped = remember(text) { ResultFormat.clip(text) }
            val blocks = remember(clipped.text) { ResultFormat.blocks(clipped.text) }
            Column(Modifier.fillMaxWidth().testTag("tool-output").clearAndSetSemantics { semanticsText = AnnotatedString(clipped.text) }, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                blocks.forEach { ResultBlockView(it) }
                if (clipped.omitted > 0) Text(stringResource(R.string.result_clipped, clipped.omitted), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = {
                    (ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("Blade", text))
                }, modifier = Modifier.testTag("copy")) { Text(stringResource(R.string.copy)) }
                OutlinedButton(onClick = {
                    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
                    ctx.startActivity(Intent.createChooser(send, null))
                }, modifier = Modifier.testTag("share")) { Text(stringResource(R.string.share)) }
            }
        }
        out.files.forEach { f ->
            OutlinedButton(onClick = { launch { host.save(f.name, f.type, f.bytes) } }, modifier = Modifier.testTag("save-${f.name}")) { Text(stringResource(R.string.save_file, f.name)) }
        }
    }
}

@Composable
private fun ResultBlockView(b: ResultBlock) {
    val type = MaterialTheme.typography
    when (b) {
        is ResultBlock.Title -> Text(b.text, style = type.titleLarge, fontWeight = FontWeight.SemiBold)
        is ResultBlock.Heading -> Text(b.text, Modifier.padding(top = 6.dp), style = type.titleMedium, fontWeight = FontWeight.SemiBold)
        is ResultBlock.Finding -> Row {
            val (mark, color) = when (b.severity) {
                ResultBlock.Severity.PROBLEM -> "✗" to MaterialTheme.colorScheme.error
                ResultBlock.Severity.WARNING -> "!" to MaterialTheme.colorScheme.tertiary
                ResultBlock.Severity.NOTE -> "i" to MaterialTheme.colorScheme.primary
                ResultBlock.Severity.PASS -> "✓" to MaterialTheme.colorScheme.primary
            }
            Text(mark, Modifier.width(24.dp), color = color, fontWeight = FontWeight.Bold)
            Text(b.text, style = type.bodyMedium)
        }
        is ResultBlock.Detail -> Text(b.text, Modifier.padding(start = 24.dp), style = type.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        is ResultBlock.Bullet -> Row(Modifier.padding(start = (12 + 16 * b.level).dp)) { Text("•", Modifier.width(16.dp)); Text(b.text, style = type.bodyMedium) }
        is ResultBlock.Numbered -> Row { Text("${b.n}.", Modifier.width(28.dp), fontWeight = FontWeight.Medium); Text(b.text, style = type.bodyMedium) }
        is ResultBlock.Quote -> Text(b.text, Modifier.padding(start = 12.dp), style = type.bodyMedium, fontStyle = androidx.compose.ui.text.font.FontStyle.Italic, color = MaterialTheme.colorScheme.onSurfaceVariant)
        is ResultBlock.Row -> Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { b.cells.forEach { Text(it, Modifier.weight(1f), style = type.bodyMedium) } }
        is ResultBlock.Line -> Text(b.text, style = type.bodyMedium)
        is ResultBlock.Code -> Text(
            b.text, Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical = 2.dp),
            fontFamily = FontFamily.Monospace, style = type.bodySmall,
        )
    }
}

@Composable
private fun OptionRow(o: ToolOption, value: Any?, set: (Any?) -> Unit) {
    val tag = Modifier.testTag("opt-${o.id}")
    when (o.type) {
        "bool" -> Row(Modifier.fillMaxWidth().then(tag), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
            Text(o.label, Modifier.weight(1f)); Switch(checked = value == true, onCheckedChange = { set(it) })
        }
        "select" -> {
            var open by remember { mutableStateOf(false) }
            Column(tag) {
                Text(o.label, style = MaterialTheme.typography.bodySmall)
                Box {
                    OutlinedButton(onClick = { open = true }) { Text(value?.toString().orEmpty().ifEmpty { o.choices.firstOrNull()?.second.orEmpty() }) }
                    DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                        o.choices.forEach { (v, label) -> DropdownMenuItem(text = { Text(label) }, onClick = { set(v); open = false }) }
                    }
                }
            }
        }
        "number", "int", "range" -> {
            var text by remember { mutableStateOf(value?.let { if (o.type == "int" && it is Number) it.toLong().toString() else it.toString() }.orEmpty()) }
            OutlinedTextField(
                value = text, onValueChange = { text = it; set(if (o.type == "int" || (o.type == "range" && o.step != null && o.step % 1.0 == 0.0)) it.toLongOrNull() else it.toDoubleOrNull()) }, label = { Text(o.label) }, singleLine = true,
                supportingText = if (o.min != null && o.max != null) ({ Text("${o.min} – ${o.max}") }) else null,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth().then(tag),
            )
        }
        else -> OutlinedTextField(
            value = value?.toString().orEmpty(), onValueChange = { set(it) }, label = { Text(o.label) }, placeholder = o.placeholder?.let { { Text(it) } },
            singleLine = o.type != "textarea", modifier = Modifier.fillMaxWidth().then(tag),
        )
    }
}
