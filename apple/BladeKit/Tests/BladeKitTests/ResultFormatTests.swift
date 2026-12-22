import Testing
@testable import BladeKit

@Suite struct ResultFormatTests {
    @Test func aReportBecomesHeadingsFindingsAndBullets() {
        let text = "# SEO audit\n\nProblems: 0 · Warnings: 1\n\n## Warnings\n! Title is short\n  Add more words.\n  - /a\n  - /b\n\n## Not checked\n- Links"
        let b = ResultFormat.blocks(text)
        #expect(b.first == .title("SEO audit"))
        #expect(b.contains(.heading("Warnings")))
        #expect(b.contains(.finding(.warning, "Title is short")))
        #expect(b.contains(.detail("Add more words.")))
        #expect(b.contains(.bullet("/a", level: 1)))
        #expect(b.contains(.bullet("Links", level: 0)))
    }

    @Test func dataAndCodeStayInOneCodeBlock() {
        #expect(ResultFormat.blocks("5d41402abc4b2a76b9719d911017c592") == [.code("5d41402abc4b2a76b9719d911017c592")])
        #expect(ResultFormat.blocks("{\"a\": 1, \"b\": [1, 2]}").first == .code("{\"a\": 1, \"b\": [1, 2]}"))
        #expect(ResultFormat.looksLikeCode(".a { color: red; margin: 0 }"))
        #expect(ResultFormat.looksLikeCode("a,b,c\n1,2,3\n4,5,6"))
        #expect(!ResultFormat.looksLikeCode("Your text has 12 words and 3 sentences."))
    }

    @Test func proseAndMarkdownBecomeBlocks() {
        let b = ResultFormat.blocks("Words: 12\n\n1. First\n2. Second\n\n> careful\n\n* item\n```\nlet x = 1\n```")
        #expect(b.contains(.line("Words: 12")))
        #expect(b.contains(.numbered(2, "Second")))
        #expect(b.contains(.quote("careful")))
        #expect(b.contains(.bullet("item", level: 0)))
        #expect(b.contains(.code("let x = 1")))
    }

    @Test func clipLimitsLinesAndTotal() {
        let r = ResultFormat.clip(String(repeating: "x", count: 5000) + "\nshort")
        #expect(r.omitted == 4600)
        #expect(r.text.hasSuffix("short"))
    }

    @Test func dataAddressesAndLongWordsAreShortened() {
        let uri = "data:image/gif;base64," + String(repeating: "R0lGOD", count: 200)
        let t = ResultFormat.tidy("icon \(uri) end")
        #expect(t.contains("[embedded image/gif"))
        #expect(!t.contains("R0lGOD"))
        let long = ResultFormat.tidy("https://example.com/" + String(repeating: "a", count: 200))
        #expect(long.count < 70 && long.contains("…"))
    }
}
