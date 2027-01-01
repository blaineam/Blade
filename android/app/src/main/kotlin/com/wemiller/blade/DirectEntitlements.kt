package com.wemiller.blade

import android.content.Context
import androidx.core.content.edit
import com.wemiller.blade.bridge.BridgeException
import com.wemiller.blade.bridge.Entitlements
import com.wemiller.blade.bridge.EntitlementProvider
import com.wemiller.blade.bridge.ProductId
import com.wemiller.blade.licence.LicenceStatus
import com.wemiller.blade.licence.LicenceSync
import com.wemiller.blade.licence.LinkedKey
import com.wemiller.blade.licence.RefreshResult
import com.wemiller.blade.licence.Reason
import com.wemiller.blade.licence.RevocationStore
import com.wemiller.blade.licence.LicenceFormat

/** Keeps the person's licence key on the device (it is signed, so it is not a secret) and the newest revocation list. */
class LicenceStore(context: Context) {
    private val prefs = context.getSharedPreferences("blade_licence", Context.MODE_PRIVATE)
    var key: String?
        get() = prefs.getString("key", null)
        set(value) { prefs.edit { if (value == null) remove("key") else putString("key", value) } }
    /** Seconds since the epoch of the last licence sync attempt, so a launch loop cannot hammer the service. */
    var lastSync: Long
        get() = prefs.getLong("last_sync", 0)
        set(value) { prefs.edit { putLong("last_sync", value) } }
    var revocations: String?
        get() = prefs.getString("revocations", null)
        set(value) { prefs.edit { putString("revocations", value) } }
}

/**
 * The direct build's entitlement provider: ownership is a signed licence key, always verified on the device against the
 * embedded public keys. Buying happens in the browser (the checkout page issues the key); the key comes back by the
 * `blade://license?key=` link or by pasting it. The app contacts the licensing service only to exchange the licence for a
 * fresh one shortly before it expires and to fetch the signed revocation list (see [syncLicence]); no analytics, no personal data.
 */
class DirectEntitlements(
    private val store: LicenceStore,
    publicKeyCsv: String,
    private val buyUrl: String,
    private val askForKey: suspend () -> String?,
    private val openBuyPage: (String) -> Unit,
    private val saveFile: suspend (String, String, ByteArray) -> Unit,
    private val strings: Strings,
    /** Replaced by QA launches in debug builds (see MainActivity.onNewIntent); never changed in release. */
    @Volatile var debug: DebugFlags = DebugFlags(),
) : EntitlementProvider {
    /** Text the provider shows through the page, from resources so it is translated. */
    class Strings(val invalid: String, val revoked: String, val buyUnavailable: String, val proRequired: String, val fetchNeedsPro: String)

    /** QA switches that exist only in debug builds (intent extras); all false in release. */
    data class DebugFlags(val proUnlocked: Boolean = false, val freshInstall: Boolean = false)

    private fun now() = System.currentTimeMillis() / 1000

    private val keys = LicenceFormat.parsePublicKeys(publicKeyCsv)
    private val verifier = LicenceFormat.verifier(keys)
    private val revocations = RevocationStore(keys, LicenceFormat.PREFIX).also { r -> store.revocations?.let { r.accept(it) } }
    /** A key accepted during this run; fresh-install QA runs ignore a key stored by an earlier run. */
    @Volatile private var sessionKey: String? = null

    /** Takes a key (pasted or from a link). Returns null when it was accepted, else the reason to show. */
    /** A QA launch starts from a clean slate: a key accepted earlier in this process no longer counts. */
    fun forgetSessionKey() { sessionKey = null }

    fun accept(key: String): String? = when (val s = verifier.verify(key, now(), null, revocations.list.ids)) {
        is LicenceStatus.Active, is LicenceStatus.Grace -> { store.key = key.trim(); sessionKey = key.trim(); null }
        is LicenceStatus.Invalid -> if (s.reason == Reason.REVOKED) strings.revoked else strings.invalid
    }

    /** The key in use: fresh-install QA runs only know the one accepted during this run. */
    private val currentKey: String? get() = if (debug.freshInstall) sessionKey else store.key

    /** What a key that arrived by link may do to the one in use. */
    fun linked(key: String): LinkedKey {
        val now = now()
        fun check(k: String) = verifier.verify(k, now, null, revocations.list.ids)
        return LinkedKey.decide(currentKey?.let(::check), check(key))
    }

    /**
     * Refreshes the stored licence when it is near its end and fetches the revocation list, at most every [SYNC_EVERY_SECONDS].
     * Any failure (offline, server error, forged answer) leaves access exactly as it was.
     */
    fun syncLicence(sync: LicenceSync, force: Boolean = false) {
        val now = now()
        if (!force && now - store.lastSync < SYNC_EVERY_SECONDS) return
        store.lastSync = now
        sync.fetchRevocations()?.let { text -> if (revocations.accept(text)) store.revocations = text }
        val key = store.key ?: return
        when (val r = sync.refresh(key, now)) {
            is RefreshResult.Refreshed -> store.key = r.token
            is RefreshResult.Refused, RefreshResult.NotNeeded, RefreshResult.Unavailable -> Unit
        }
    }

    override suspend fun owned(): Set<String> {
        if (debug.proUnlocked) return setOf(ProductId.PRO)
        val key = currentKey ?: return emptySet()
        return Entitlements.productsFor(verifier.verify(key, now(), null, revocations.list.ids))
    }

    override suspend fun purchase(product: String) {
        if (buyUrl.isEmpty()) throw BridgeException(strings.buyUnavailable)
        openBuyPage(buyUrl)
    }

    override suspend fun restore() {
        val key = askForKey() ?: return
        accept(key)?.let { throw BridgeException(it) }
    }

    override suspend fun price(product: String): String? = null

    /** Native-only tools are Pro: refused unless the licence unlocks them. Runs off the main thread. */
    override suspend fun runNative(tool: String, input: String, opts: org.json.JSONObject): String {
        if (!debug.proUnlocked && ProductId.PRO !in owned())
            throw BridgeException(if (tool == com.wemiller.blade.nativetools.NativeTools.FETCH) strings.fetchNeedsPro else strings.proRequired)
        return kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            try { com.wemiller.blade.nativetools.NativeTools.run(tool, input, opts) }
            catch (e: com.wemiller.blade.nativetools.ToolRefusal) { throw BridgeException(e.message ?: "Failed") }
        }
    }

    override suspend fun save(name: String, mime: String, bytes: ByteArray) = saveFile(name, mime, bytes)

    private companion object { const val SYNC_EVERY_SECONDS = 6 * 3600L }
}
