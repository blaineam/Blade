package com.wemiller.blade.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit

/** Where the person is: the home list, a list of tools, or one tool. */
sealed interface Dest {
    data object Home : Dest
    /** [kind] is all, favorites, recents, category or search; [arg] is the category id. */
    data class Tools(val kind: String, val arg: String = "") : Dest
    data class Tool(val id: String) : Dest
}

/** What the screens read and change: the catalog, favourites and recents (kept on the device), Pro state and the back stack. */
class AppState(context: Context, val catalog: Catalog, initialPro: Boolean, val startTool: String?) {
    private val prefs = context.getSharedPreferences("blade_ui", Context.MODE_PRIVATE)
    var isPro by mutableStateOf(initialPro)
    var showPlans by mutableStateOf(false)
    var search by mutableStateOf("")
    val stack = mutableStateListOf<Dest>(Dest.Home).also { s -> startTool?.takeIf { catalog.tool(it) != null }?.let { s += Dest.Tool(it) } }
    val favorites = mutableStateListOf<String>().also { it += (prefs.getString("favorites", "") ?: "").split(',').filter(String::isNotBlank) }
    val recents = mutableStateListOf<String>().also { it += (prefs.getString("recents", "") ?: "").split(',').filter(String::isNotBlank) }

    val current get() = stack.last()
    fun open(d: Dest) { stack += d; if (d is Dest.Tool) remember(d.id) }
    fun back(): Boolean { if (stack.size <= 1) return false; stack.removeAt(stack.lastIndex); return true }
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
