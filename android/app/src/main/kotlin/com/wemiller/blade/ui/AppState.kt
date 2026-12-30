package com.wemiller.blade.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import com.wemiller.blade.licence.PlansResult
import com.wemiller.blade.results.OfferStore
import com.wemiller.blade.results.PlansOffer

/** Where the person is: the home list, a list of tools, or one tool. */
sealed interface Dest {
    data object Home : Dest
    /** [kind] is all, favorites, recents, category or search; [arg] is the category id. */
    data class Tools(val kind: String, val arg: String = "") : Dest
    data class Tool(val id: String) : Dest
}

/** What the screens read and change: the catalog, favourites and recents (kept on the device), Pro state and the back stack. */
class AppState(context: Context, val catalog: Catalog, initialPro: Boolean, val startTool: String?, private val offersEnabled: Boolean = true) {
    private val prefs = context.getSharedPreferences("blade_ui", Context.MODE_PRIVATE)
    private val offerPrefs = context.getSharedPreferences("blade_offer", Context.MODE_PRIVATE)
    private val plansOffer = PlansOffer(object : OfferStore {
        override fun int(key: String) = offerPrefs.getInt(key, 0)
        override fun set(key: String, value: Int) { offerPrefs.edit { putInt(key, value) } }
    })
    private var wonThisSession = false
    var isPro by mutableStateOf(initialPro)
    var showPlans by mutableStateOf(false)
    /** What the service last said the plans and prices are; null until the first answer. Kept only while the app runs. */
    var plans by mutableStateOf<PlansResult?>(null)
    var search by mutableStateOf("")
    val stack = mutableStateListOf<Dest>(Dest.Home).also { s -> startTool?.takeIf { catalog.tool(it) != null }?.let { s += Dest.Tool(it) } }
    val favorites = mutableStateListOf<String>().also { it += (prefs.getString("favorites", "") ?: "").split(',').filter(String::isNotBlank) }
    val recents = mutableStateListOf<String>().also { it += (prefs.getString("recents", "") ?: "").split(',').filter(String::isNotBlank) }

    val current get() = stack.last()
    fun open(d: Dest) { stack += d; if (d is Dest.Tool) remember(d.id) }
    fun back(): Boolean {
        if (stack.size <= 1) return false
        val left = stack.removeAt(stack.lastIndex)
        if (left is Dest.Tool) {
            // Leaving a tool with a result on screen counts as one finished piece of work.
            if (resultOnScreen) { plansOffer.recordWin(); wonThisSession = true }
            resultOnScreen = false
            calmMoment()
        }
        return true
    }

    /** The tool page reports whether it is showing a result; leaving it then counts toward the rare, earned offer of the optional plans. */
    var resultOnScreen = false

    /** Plans opened by a tap or a locked tool: starts the wait before any offer; uses up none. */
    fun openPlans() { plansOffer.recordSeen(); showPlans = true }

    /** Leaving a tool is the calm moment: offer the plans only after something was finished, to someone who has not bought. */
    private fun calmMoment() {
        if (!offersEnabled || !wonThisSession || showPlans) return
        wonThisSession = false
        if (plansOffer.decision(isPro) == PlansOffer.Decision.SHOW) { plansOffer.recordOffer(); showPlans = true }
    }
    fun isLocked(t: ToolInfo) = t.pro && !isPro

    fun toggleFavorite(id: String) {
        if (!favorites.remove(id)) favorites += id
        prefs.edit { putString("favorites", favorites.joinToString(",")) }
    }

    private fun remember(id: String) {
        recents.remove(id); recents.add(0, id)
        while (recents.size > 30) recents.removeAt(recents.lastIndex)
        prefs.edit { putString("recents", recents.joinToString(",")) }
    }

    fun tools(d: Dest.Tools): List<ToolInfo> = when (d.kind) {
        "favorites" -> favorites.mapNotNull(catalog::tool)
        "recents" -> recents.mapNotNull(catalog::tool)
        "category" -> catalog.inCategory(d.arg)
        "search" -> catalog.search(search)
        else -> catalog.tools.sortedBy { it.name.lowercase() }
    }
}
