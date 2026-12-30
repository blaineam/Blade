package com.wemiller.blade.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.wemiller.blade.R
import com.wemiller.blade.licence.Plan
import com.wemiller.blade.licence.PlansResult

/**
 * The Blade Pro plans: what Pro adds, the plans with the prices the licensing service answers right now, Buy (the buy page in the
 * browser), the key entry and the support note. One scrolling column, so it also works on a small screen or with very large text.
 */
@Composable
internal fun PlansScreen(state: AppState, host: Host) {
    val close = { state.showPlans = false }
    BackHandler(onBack = close)
    val focus = LocalFocusManager.current
    var attempt by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(!state.isPro) }
    LaunchedEffect(Unit) { focus.clearFocus() }
    LaunchedEffect(attempt, state.isPro) {
        if (state.isPro) return@LaunchedEffect
        loading = true
        val answer = host.loadPlans()
        // Prices already on screen stay there when a later refresh fails.
        if (answer is PlansResult.Loaded || state.plans !is PlansResult.Loaded) state.plans = answer
        loading = false
    }

    Surface(Modifier.fillMaxSize().testTag("plans")) {
        Scaffold(topBar = {
            Bar(stringResource(if (state.isPro) R.string.pro_on else R.string.pro_unlock), null) {
                TextButton(onClick = close, modifier = Modifier.testTag("paywall-close")) { Text(stringResource(R.string.close)) }
            }
        }) { pad ->
            BoxWithConstraints(Modifier.padding(pad).fillMaxSize(), contentAlignment = Alignment.TopCenter) {
                // The picture is the first thing to go when space is short: the plans matter more.
                val roomForPicture = maxHeight >= 560.dp && LocalDensity.current.fontScale < 1.5f
                Column(
                    Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Column(Modifier.widthIn(max = 560.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        if (roomForPicture) Picture()
                        Included(state.catalog.tools.count { it.pro })
                        if (!state.isPro) Offer(state.plans, loading, { attempt++ }, host)
                        Text(stringResource(R.string.pro_free_stays), style = MaterialTheme.typography.bodySmall)
                        if (!state.isPro) Text(stringResource(R.string.plans_how), style = MaterialTheme.typography.bodySmall)
                        Text(stringResource(R.string.pro_note), Modifier.testTag("support-note"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

/** The app's own colors and blade. Decoration only, so screen readers skip it. */
@Composable
private fun Picture() {
    Box(
        Modifier.fillMaxWidth().height(120.dp).clip(RoundedCornerShape(24.dp))
            .background(Brush.linearGradient(listOf(Color(0xFF1D4ED8), Color(0xFF1E3A8A), Color(0xFF0A1330))))
            .drawBehind {
                val middle = Offset(size.width / 2, size.height / 2)
                drawCircle(Brush.radialGradient(listOf(Color(0x6622D3EE), Color.Transparent), middle, size.height), size.height, middle)
                for (i in 1..5) drawCircle(Color.White.copy(alpha = 0.16f - i * 0.025f), size.height * (0.3f + i * 0.28f), middle, style = Stroke(1.dp.toPx()))
            },
        contentAlignment = Alignment.Center,
    ) { Image(painterResource(R.drawable.ic_launcher_foreground), contentDescription = null, Modifier.size(172.dp)) }
}

@Composable
private fun Included(proTools: Int) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(stringResource(R.string.pro_included), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
        if (proTools > 0) Text(stringResource(R.string.pro_included_count, proTools), style = MaterialTheme.typography.bodyMedium)
        IncludedRow(R.drawable.ic_pro_convert, R.string.pro_included_convert)
        IncludedRow(R.drawable.ic_pro_audit, R.string.pro_included_audit)
        IncludedRow(R.drawable.ic_pro_network, R.string.pro_included_network)
        IncludedRow(R.drawable.ic_pro_folder, R.string.pro_included_folders)
    }
}

@Composable
private fun IncludedRow(icon: Int, text: Int) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(32.dp).clip(RoundedCornerShape(10.dp)).background(Color(0xFF1E3A8A)), contentAlignment = Alignment.Center) {
            Icon(painterResource(icon), contentDescription = null, Modifier.size(20.dp), tint = Color(0xFFBFDBFE))
        }
        Text(stringResource(text), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun Offer(result: PlansResult?, loading: Boolean, retry: () -> Unit, host: Host) {
    val plans = (result as? PlansResult.Loaded)?.plans.orEmpty()
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val chosen = plans.firstOrNull { it.id == picked } ?: plans.firstOrNull { it.kind == Plan.Kind.YEARLY } ?: plans.firstOrNull()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        when {
            chosen != null -> {
                Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    plans.forEach { p -> PlanRow(p, p.id == chosen.id) { picked = p.id } }
                }
                WideButton(R.string.buy_pro, "buy-pro") { host.buy(chosen.id) }
            }
            loading -> Row(Modifier.fillMaxWidth().padding(vertical = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                CircularProgressIndicator(Modifier.size(24.dp))
                Text(stringResource(R.string.plans_loading), Modifier.testTag("plans-loading"))
            }
            else -> {
                Text(stringResource(R.string.plans_failed), Modifier.testTag("plans-failed"), style = MaterialTheme.typography.bodyMedium)
                WideButton(R.string.plans_open_page, "plans-open-page") { host.buy(null) }
                OutlinedButton(onClick = retry, modifier = Modifier.fillMaxWidth().testTag("plans-retry")) { Text(stringResource(R.string.plans_retry), textAlign = TextAlign.Center) }
            }
        }
        OutlinedButton(onClick = host.haveKey, modifier = Modifier.fillMaxWidth().testTag("have-key")) { Text(stringResource(R.string.have_key), textAlign = TextAlign.Center) }
    }
}

@Composable
private fun WideButton(text: Int, tag: String, onClick: () -> Unit) =
    Button(onClick = onClick, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag(tag)) {
        Text(stringResource(text), style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
    }

@Composable
private fun PlanRow(plan: Plan, selected: Boolean, pick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
        color = if (selected) colors.secondaryContainer else colors.surfaceContainer,
        border = BorderStroke(if (selected) 2.dp else 1.dp, if (selected) colors.primary else colors.outlineVariant),
    ) {
        Row(
            Modifier.fillMaxWidth().selectable(selected = selected, role = Role.RadioButton, onClick = pick).testTag("plan-${plan.id}").padding(12.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            RadioButton(selected = selected, onClick = null)
            Column(Modifier.weight(1f)) {
                Text(stringResource(plan.title), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Text(plan.detail(), style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}

private val Plan.title get() = when (kind) {
    Plan.Kind.MONTHLY -> R.string.plan_monthly
    Plan.Kind.YEARLY -> R.string.plan_yearly
    Plan.Kind.LIFETIME -> R.string.plan_lifetime
}

@Composable
private fun Plan.detail(): String {
    val price = priceText(LocalConfiguration.current.locales[0])
    val text = when (kind) {
        Plan.Kind.MONTHLY -> stringResource(R.string.plan_monthly_price, price)
        Plan.Kind.YEARLY -> stringResource(R.string.plan_yearly_price, price)
        Plan.Kind.LIFETIME -> stringResource(R.string.plan_lifetime_price, price)
    }
    return if (freeTrialDays > 0 && kind != Plan.Kind.LIFETIME) stringResource(R.string.plan_trial, freeTrialDays, text) else text
}
