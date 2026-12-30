package com.wemiller.blade.licence

import java.math.BigDecimal
import java.net.URLEncoder
import java.text.NumberFormat
import java.util.Currency
import java.util.Locale
import org.json.JSONException
import org.json.JSONObject

/**
 * One way to buy Blade Pro, exactly as the licensing service lists it. Nothing about a plan is written into the app: the price, the
 * currency and the length of a free trial all come from the service each time the plans screen opens.
 */
data class Plan(val id: String, val kind: Kind, val price: Long, val currency: String, val freeTrialDays: Int) {
    enum class Kind { MONTHLY, YEARLY, LIFETIME }

    /** The price the way the person's region writes it. [price] is in the currency's smallest unit (cents for USD, yen for JPY). */
    fun priceText(locale: Locale): String {
        val unit = Currency.getInstance(currency)
        val digits = unit.defaultFractionDigits.coerceAtLeast(0)
        val format = NumberFormat.getCurrencyInstance(locale)
        format.currency = unit
        format.minimumFractionDigits = digits
        format.maximumFractionDigits = digits
        return format.format(BigDecimal.valueOf(price, digits))
    }
}

sealed interface PlansResult {
    data class Loaded(val plans: List<Plan>) : PlansResult
    /** Offline, a server problem, or an answer that is not a plan list. The screen says so and offers the buy page. */
    data object Unavailable : PlansResult
}

/** Reads the public plan list (`GET /v1/plans/blade`). Nothing is sent, and nothing it answers can unlock anything: only a signed key does. */
class PlanList(baseUrl: String, private val transport: LicenceTransport = HttpTransport()) {
    private val base = baseUrl.trimEnd('/')

    fun fetch(): PlansResult {
        val answer = transport.get("$base/v1/plans/${LicenceFormat.PRODUCT}")
        if (answer.code !in 200..299) return PlansResult.Unavailable
        val plans = parse(answer.text)
        return if (plans.isEmpty()) PlansResult.Unavailable else PlansResult.Loaded(plans)
    }

    companion object {
        private val KINDS = mapOf("pro-monthly" to Plan.Kind.MONTHLY, "pro-yearly" to Plan.Kind.YEARLY, "pro-lifetime" to Plan.Kind.LIFETIME)

        /** Plans with a price, in the service's own order. Gifts, plans without a price and anything unknown or malformed are left out. */
        fun parse(json: String): List<Plan> = try {
            val list = JSONObject(json).optJSONArray("plans")
            (0 until (list?.length() ?: 0)).mapNotNull { i ->
                val o = list?.optJSONObject(i) ?: return@mapNotNull null
                val id = o.optString("plan")
                val kind = KINDS[id] ?: return@mapNotNull null
                val price = o.optLong("price_cents", 0)
                val currency = o.optString("currency").uppercase(Locale.ROOT)
                if (price <= 0 || !knownCurrency(currency)) return@mapNotNull null
                Plan(id, kind, price, currency, o.optInt("free_trial_days", 0).coerceAtLeast(0))
            }.distinctBy { it.id }
        } catch (_: JSONException) { emptyList() }

        private fun knownCurrency(code: String): Boolean = try { Currency.getInstance(code); true } catch (_: IllegalArgumentException) { false }

        /** The buy page with the person's language and, when they chose one, their plan already picked. Buying itself always happens there. */
        fun buyPage(buyUrl: String, language: String, planId: String? = null): String {
            val query = listOfNotNull("lang" to language, planId?.let { "plan" to it })
                .joinToString("&") { (k, v) -> "$k=${URLEncoder.encode(v, "UTF-8")}" }
            return buyUrl + (if ('?' in buyUrl) "&" else "?") + query
        }
    }
}
