import Foundation
import Network
import Testing
@testable import BladeKit

@Suite("Bonjour browser")
struct MdnsTests {
    @Test func typesAreValidated() throws {
        #expect(try MdnsTools.types("").count == MdnsTools.commonTypes.count)
        #expect(try MdnsTools.types(" _HTTP._tcp.local. ") == ["_http._tcp"])
        for bad in ["http", "_x", "_x._ftp", "_a b._tcp", "example.com", "_http._tcp; rm", String(repeating: "a", count: 40) + "._tcp"] {
            #expect(throws: ToolRefusal.self) { try MdnsTools.types(bad) }
        }
    }

    @Test func formatsFindingsAndNothing() {
        let none = MdnsTools.format([], types: ["_http._tcp"], seconds: 3)
        #expect(none.contains("nothing answered"))
        let text = MdnsTools.format([
            FoundService(name: "Printer", type: "_ipp._tcp", address: "192.168.1.5", port: 631, txt: ["rp": "ipp/print", "ty": "Acme"]),
            FoundService(name: "Web", type: "_http._tcp", port: 80),
        ], types: MdnsTools.commonTypes, seconds: 3)
        #expect(text.hasPrefix("Looked for 16 common service types for 3 s: 2 found"))
        #expect(text.contains("Printer  _ipp._tcp  192.168.1.5:631"))
        #expect(text.contains("rp=ipp/print  ty=Acme"))
        #expect(text.contains("Web  _http._tcp  port 80"))
        #expect(text.range(of: "Web")!.lowerBound < text.range(of: "Printer")!.lowerBound)   // sorted by type
    }

    @Test func runUsesTheInjectedBrowserAndClampsTime() async throws {
        actor Seen { var types: [String] = []; var secs = 0.0; func set(_ t: [String], _ s: Double) { types = t; secs = s } }
        let seen = Seen()
        let tools = MdnsTools(rate: RateLimiter(minGap: 0)) { types, secs in await seen.set(types, secs); return [FoundService(name: "Mac", type: "_ssh._tcp", address: "10.0.0.2", port: 22)] }
        let out = try await tools.run(type: "_ssh._tcp", seconds: 99)
        #expect(out.contains("Mac  _ssh._tcp  10.0.0.2:22"))
        #expect(await seen.types == ["_ssh._tcp"])
        #expect(await seen.secs == 8)
    }

    @Test func dispatchesFromTheBridgeIds() { #expect(NativeTools.ids.contains("native-mdns")) }
}
