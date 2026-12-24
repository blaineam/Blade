package com.wemiller.blade

import com.wemiller.blade.results.ResultBlock
import com.wemiller.blade.results.ResultFormat
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ResultFormatTest {
    @Test fun aReportBecomesHeadingsFindingsAndBullets() {
        val b = ResultFormat.blocks("# SEO audit\n\nProblems: 0 · Warnings: 1\n\n## Warnings\n! Title is short\n  Add more words.\n  - /a\n  - /b\n\n## Not checked\n- Links")
        assertEquals(ResultBlock.Title("SEO audit"), b.first())
        assertTrue(ResultBlock.Heading("Warnings") in b)
        assertTrue(ResultBlock.Finding(ResultBlock.Severity.WARNING, "Title is short") in b)
        assertTrue(ResultBlock.Detail("Add more words.") in b)
        assertTrue(ResultBlock.Bullet("/a", 1) in b)
        assertTrue(ResultBlock.Bullet("Links", 0) in b)
    }

    @Test fun dataAndCodeStayInOneCodeBlock() {
        assertEquals(listOf(ResultBlock.Code("5d41402abc4b2a76b9719d911017c592")), ResultFormat.blocks("5d41402abc4b2a76b9719d911017c592"))
        assertEquals(ResultBlock.Code("{\"a\": 1, \"b\": [1, 2]}"), ResultFormat.blocks("{\"a\": 1, \"b\": [1, 2]}").first())
        assertTrue(ResultFormat.looksLikeCode(".a { color: red; margin: 0 }"))
        assertTrue(ResultFormat.looksLikeCode("a,b,c\n1,2,3\n4,5,6"))
        assertFalse(ResultFormat.looksLikeCode("Your text has 12 words and 3 sentences."))
    }

    @Test fun proseAndMarkdownBecomeBlocks() {
        val b = ResultFormat.blocks("Words: 12\n\n1. First\n2. Second\n\n> careful\n\n* item\n```\nlet x = 1\n```")
        assertTrue(ResultBlock.Line("Words: 12") in b)
        assertTrue(ResultBlock.Numbered(2, "Second") in b)
        assertTrue(ResultBlock.Quote("careful") in b)
        assertTrue(ResultBlock.Bullet("item", 0) in b)
        assertTrue(ResultBlock.Code("let x = 1") in b)
    }

    @Test fun clipLimitsLinesAndTotal() {
        val r = ResultFormat.clip("x".repeat(5000) + "\nshort")
        assertEquals(4600, r.omitted)
        assertTrue(r.text.endsWith("short"))
    }

    @Test fun dataAddressesAndLongWordsAreShortened() {
        val t = ResultFormat.tidy("icon data:image/gif;base64," + "R0lGOD".repeat(200) + " end")
        assertTrue(t.contains("[embedded image/gif"))
        assertFalse(t.contains("R0lGOD"))
        val long = ResultFormat.tidy("https://example.com/" + "a".repeat(200))
        assertTrue(long.length < 70 && long.contains("…"))
    }
}
