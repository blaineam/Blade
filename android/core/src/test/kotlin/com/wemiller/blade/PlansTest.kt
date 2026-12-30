package com.wemiller.blade

import com.wemiller.blade.licence.HttpAnswer
import com.wemiller.blade.licence.LicenceTransport
import com.wemiller.blade.licence.Plan
import com.wemiller.blade.licence.PlanList
import com.wemiller.blade.licence.PlansResult
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** The amounts here are made up. The real ones exist only in the service, and the app shows whatever it answers. */
class PlansTest {
    private class Fake(val answer: HttpAnswer) : LicenceTransport {
        var url = ""
        override fun post(url: String, bearer: String, jsonBody: String): HttpAnswer = throw AssertionError("the plan list never posts")
        override fun get(url: String): HttpAnswer { this.url = url; return answer }
    }
    private fun plan(id: String, cents: String, currency: String = "\"usd\"", trial: String = "null") =
        """{"plan":"$id","tier":null,"kind":"subscription","features":["pro_launch"],"trial":null,"free_trial_days":$trial,"price_cents":$cents,"currency":$currency}"""
    private fun list(vararg plans: String) = """{"plans":[${plans.joinToString(",")}]}"""

    @Test fun theServicesPlansComeThroughWithTheirPricesAndTrial() {
        val t = Fake(HttpAnswer(200, list(plan("pro-monthly", "111"), plan("pro-yearly", "2222", trial = "7"), plan("pro-lifetime", "3333"))))
        val r = PlanList("https://example.test/", t).fetch()
        assertEquals("https://example.test/v1/plans/blade", t.url)
        assertEquals(PlansResult.Loaded(listOf(
            Plan("pro-monthly", Plan.Kind.MONTHLY, 111, "USD", 0), Plan("pro-yearly", Plan.Kind.YEARLY, 2222, "USD", 7), Plan("pro-lifetime", Plan.Kind.LIFETIME, 3333, "USD", 0),
        )), r)
    }

    @Test fun giftsPlansWithoutAPriceAndUnknownPlansAreLeftOut() {
        val got = PlanList.parse(list(plan("gift", "null", "null"), plan("pro-monthly", "null", "null"), plan("pro-yearly", "0"), plan("pro-weekly", "50"), plan("pro-lifetime", "500", "\"nope\""), plan("pro-lifetime", "700", "\"eur\"")))
        assertEquals(listOf(Plan("pro-lifetime", Plan.Kind.LIFETIME, 700, "EUR", 0)), got)
    }

    @Test fun offlineAndBrokenAnswersAreUnavailableNeverACrash() {
        for (a in listOf(HttpAnswer(0, ""), HttpAnswer(500, "oops"), HttpAnswer(404, """{"error":"unknown_product"}"""), HttpAnswer(200, "<html>captive portal</html>"), HttpAnswer(200, "{}"), HttpAnswer(200, """{"plans":[]}"""), HttpAnswer(200, """{"plans":[1,null,"x"]}"""), HttpAnswer(302, "")))
            assertEquals(PlansResult.Unavailable, PlanList("https://example.test", Fake(a)).fetch(), a.toString())
    }

    @Test fun pricesReadTheWayEachRegionWritesThem() {
        fun text(cents: Long, currency: String, tag: String) = Plan("pro-yearly", Plan.Kind.YEARLY, cents, currency, 0).priceText(Locale.forLanguageTag(tag)).replace('\u00a0', ' ').replace('\u202f', ' ')
        assertEquals("$12.30", text(1230, "USD", "en-US"))
        assertEquals("12,30 €", text(1230, "EUR", "de-DE"))
        assertTrue(text(1230, "USD", "de-DE").startsWith("12,30"))
        assertTrue(text(1230, "JPY", "ja-JP").endsWith("1,230"), "yen has no smaller unit: ${text(1230, "JPY", "ja-JP")}")
    }

    @Test fun theBuyPageOpensInTheSameLanguageWithThePlanPicked() {
        assertEquals("https://example.test/buy/?lang=de&plan=pro-yearly", PlanList.buyPage("https://example.test/buy/", "de", "pro-yearly"))
        assertEquals("https://example.test/buy/?lang=pt-BR", PlanList.buyPage("https://example.test/buy/", "pt-BR"))
        assertEquals("https://example.test/buy/?a=1&lang=en", PlanList.buyPage("https://example.test/buy/?a=1", "en"))
    }

    /** A price in the app would go stale the day it changes, so none may be written into the Android sources or strings. */
    @Test fun noPriceIsWrittenIntoTheApp() {
        val money = Regex("""[$€£¥]\s?\d|\d\s?(USD|EUR|€)""")
        val files = listOf("src/main", "../app/src/main/kotlin", "../app/src/main/res").flatMap { d -> java.io.File(d).walkTopDown().filter { it.extension == "kt" || it.extension == "xml" }.toList() }
        assertTrue(files.size > 20)
        for (f in files) assertTrue(!money.containsMatchIn(f.readText()), "${f.path} seems to hold a price")
    }
}
