import Testing
@testable import BladeKit

@Suite struct ResultFormatTests {
    @Test func aReportBecomesHeadingsFindingsAndBullets() {
        let text = "# SEO audit\n\nProblems: 0 · Warnings: 1\n\n## Warnings\n! Title is short\n  Add more words.\n  - /a\n  - /b\n\n## Not checked\n- Links"
        let b = ResultFormat.blocks(text)
        #expect(b?.first == .title("SEO audit"))
        #expect(b?.contains(.heading("Warnings")) == true)
        #expect(b?.contains(.finding(.warning, "Title is short")) == true)
        #expect(b?.contains(.detail("Add more words.")) == true)
        #expect(b?.contains(.bullet("/a", level: 1)) == true)
        #expect(b?.contains(.bullet("Links", level: 0)) == true)
    }

    @Test func plainOutputIsNotAReport() {
        #expect(ResultFormat.blocks("5d41402abc4b2a76b9719d911017c592") == nil)
        #expect(ResultFormat.blocks("a - b\nc") == nil)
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
