import AppIntents
import BladeKit
import Foundation

// MARK: The tool as an entity

/// One Blade tool. The id is the tool's stable id in the catalog (never renamed), so saved shortcuts keep working.
struct ToolEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Tool"
    static let defaultQuery = ToolQuery()

    let id: String
    @Property(title: "Name") var name: String
    @Property(title: "Description") var summary: String

    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)", subtitle: "\(summary)") }

    init(_ info: ToolInfo) { id = info.id; name = info.name; summary = info.desc }
}

struct ToolQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [ToolEntity] { identifiers.compactMap(ToolCatalog.tool).map(ToolEntity.init) }
    func entities(matching string: String) async throws -> [ToolEntity] { ToolCatalog.search(string).map(ToolEntity.init) }
    func suggestedEntities() async throws -> [ToolEntity] { ToolCatalog.suggested.map(ToolEntity.init) }
}

// MARK: Run any tool

struct RunToolIntent: AppIntent {
    static let title: LocalizedStringResource = "Run a Blade Tool"
    static let description = IntentDescription("Runs one of Blade's text tools, such as Base64, JSON formatter, hashes or the network tools, and returns the result.", categoryName: "Tools")

    @Parameter(title: "Tool", description: "Which tool to run.") var tool: ToolEntity
    @Parameter(title: "Input", description: "The text to work on. Leave empty for tools that make something, like a UUID.") var input: String?
    @Parameter(title: "Options", description: "One per line as name=value. Leave empty for the defaults.") var options: String?

    static var parameterSummary: some ParameterSummary { Summary("Run \(\.$tool) on \(\.$input)") { \.$options } }

    func perform() async throws -> some ReturnsValue<String> & ProvidesDialog {
        guard let info = ToolCatalog.tool(tool.id) else { throw IntentFailure.failed("That tool is not available.") }
        let parsed = try ToolCatalog.parseOptions(options ?? "", for: info)
        do {
            let text = try await HeadlessEngine().run(tool: info.id, input: input ?? "", options: parsed)
            return .result(value: text, dialog: IntentDialog(stringLiteral: spoken(text)))
        } catch { throw IntentFailure.from(error) }
    }

    /// Siri reads the dialog aloud, so keep it short; the full text is the returned value.
    private func spoken(_ text: String) -> String {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.count <= 280 ? t : String(t.prefix(280)) + "…"
    }
}

// MARK: Network checks with their own parameters, so Siri can ask for exactly what each needs

private func runNative(_ tool: String, _ input: String, _ options: [String: JSONValue] = [:]) async throws -> String {
    do { return try await StoreEntitlements(onChange: {}).runNative(tool: tool, input: input, options: options) } catch { throw IntentFailure.from(error) }
}

private func answer(_ text: String) -> some ReturnsValue<String> & ProvidesDialog {
    let lines = text.split(separator: "\n", omittingEmptySubsequences: true)
    let spoken = lines.prefix(4).joined(separator: ". ")
    return .result(value: text, dialog: IntentDialog(stringLiteral: spoken.count <= 280 ? spoken : String(spoken.prefix(280)) + "…"))
}

struct LookUpDNSIntent: AppIntent {
    static let title: LocalizedStringResource = "Look Up DNS Records"
    static let description = IntentDescription("Asks a DNS server for a host's records.", categoryName: "Network")
    @Parameter(title: "Host name") var host: String
    @Parameter(title: "Record type", default: "A") var type: String
    static var parameterSummary: some ParameterSummary { Summary("Look up \(\.$type) records for \(\.$host)") }
    func perform() async throws -> some ReturnsValue<String> & ProvidesDialog { answer(try await runNative("native-dns-lookup", host, ["type": .string(type)])) }
}

struct CheckCertificateIntent: AppIntent {
    static let title: LocalizedStringResource = "Check a Server's Certificate"
    static let description = IntentDescription("Reads a server's TLS certificate: who it was issued to, when it expires and whether the system trusts it.", categoryName: "Network")
    @Parameter(title: "Host name") var host: String
    static var parameterSummary: some ParameterSummary { Summary("Check the certificate of \(\.$host)") }
    func perform() async throws -> some ReturnsValue<String> & ProvidesDialog { answer(try await runNative("native-tls-inspector", host)) }
}

struct CheckPortsIntent: AppIntent {
    static let title: LocalizedStringResource = "Check Open Ports"
    static let description = IntentDescription("Checks which TCP ports accept a connection on one host. Use it only on hosts you own or may test.", categoryName: "Network")
    @Parameter(title: "Host") var host: String
    @Parameter(title: "Ports", default: "80,443") var ports: String
    static var parameterSummary: some ParameterSummary { Summary("Check ports \(\.$ports) on \(\.$host)") }
    func perform() async throws -> some ReturnsValue<String> & ProvidesDialog { answer(try await runNative("native-port-check", host, ["ports": .string(ports)])) }
}

struct LookUpRegistrationIntent: AppIntent {
    static let title: LocalizedStringResource = "Look Up a Domain Registration"
    static let description = IntentDescription("Finds the registrar, expiry date and name servers of a domain or the owner of an IP address.", categoryName: "Network")
    @Parameter(title: "Domain or IP address") var query: String
    static var parameterSummary: some ParameterSummary { Summary("Look up the registration of \(\.$query)") }
    func perform() async throws -> some ReturnsValue<String> & ProvidesDialog { answer(try await runNative("native-whois", query)) }
}

struct PingHostIntent: AppIntent {
    static let title: LocalizedStringResource = "Time a Connection to a Host"
    static let description = IntentDescription("Times TCP connections to a host and port and reports the average and any loss.", categoryName: "Network")
    @Parameter(title: "Host") var host: String
    @Parameter(title: "Port", default: 443) var port: Int
    static var parameterSummary: some ParameterSummary { Summary("Time connections to \(\.$host) on port \(\.$port)") }
    func perform() async throws -> some ReturnsValue<String> & ProvidesDialog { answer(try await runNative("native-ping", host, ["port": .number(Double(port)), "count": .number(4)])) }
}

// MARK: Siri phrases

struct BladeShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: RunToolIntent(), phrases: ["Run a tool in \(.applicationName)", "Use \(.applicationName)", "Open a tool in \(.applicationName)"], shortTitle: "Run a Tool", systemImageName: "wrench.and.screwdriver")
        AppShortcut(intent: LookUpDNSIntent(), phrases: ["Look up DNS in \(.applicationName)", "DNS lookup with \(.applicationName)"], shortTitle: "DNS Lookup", systemImageName: "network")
        AppShortcut(intent: CheckCertificateIntent(), phrases: ["Check a certificate with \(.applicationName)", "Check a server certificate in \(.applicationName)"], shortTitle: "Check Certificate", systemImageName: "lock.shield")
        AppShortcut(intent: CheckPortsIntent(), phrases: ["Check ports with \(.applicationName)", "Check open ports in \(.applicationName)"], shortTitle: "Check Ports", systemImageName: "point.3.connected.trianglepath.dotted")
        AppShortcut(intent: LookUpRegistrationIntent(), phrases: ["Look up a domain in \(.applicationName)", "Who owns a domain in \(.applicationName)"], shortTitle: "Domain Lookup", systemImageName: "globe")
    }
}
