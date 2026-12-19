import AppIntents
import BladeKit
import Foundation
import UniformTypeIdentifiers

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

// MARK: Pictures in, pictures out (Siri and Shortcuts hand over files, so these do not need the folder picker)

enum EnlargeFactor: Int, AppEnum {
    case double = 2, triple = 3, quadruple = 4
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Enlarge by"
    static let caseDisplayRepresentations: [EnlargeFactor: DisplayRepresentation] = [.double: "2x", .triple: "3x", .quadruple: "4x"]
}

/// Runs a picture job off the main actor after checking Pro, with the errors Siri can say.
private func pictureJob(_ work: @escaping @Sendable () throws -> Data) async throws -> Data {
    do {
        try await StoreEntitlements(onChange: {}).requirePro()
        return try await Task.detached(priority: .userInitiated) { try work() }.value
    } catch { throw IntentFailure.from(error) }
}

struct RemoveBackgroundIntent: AppIntent {
    static let title: LocalizedStringResource = "Remove Image Background"
    static let description = IntentDescription("Cuts the main subject out of a picture on this device and returns it as a PNG with a transparent background. Nothing is uploaded.", categoryName: "Images")
    @Parameter(title: "Image", supportedContentTypes: [.image]) var image: IntentFile
    static var parameterSummary: some ParameterSummary { Summary("Remove the background from \(\.$image)") }

    func perform() async throws -> some ReturnsValue<IntentFile> & ProvidesDialog {
        let data = image.data
        let name = ((image.filename as NSString).deletingPathExtension as String) + "-cutout.png"
        let png = try await pictureJob { try SingleImage.removeBackground(data) }
        return .result(value: IntentFile(data: png, filename: name, type: .png), dialog: "The background is removed.")
    }
}

struct EnlargeImageIntent: AppIntent {
    static let title: LocalizedStringResource = "Enlarge Image"
    static let description = IntentDescription("Makes a picture 2, 3 or 4 times bigger with high-quality resampling and returns it as a PNG. It does not add detail that is not there.", categoryName: "Images")
    @Parameter(title: "Image", supportedContentTypes: [.image]) var image: IntentFile
    @Parameter(title: "Enlarge by", default: .double) var factor: EnlargeFactor
    static var parameterSummary: some ParameterSummary { Summary("Enlarge \(\.$image) by \(\.$factor)") }

    func perform() async throws -> some ReturnsValue<IntentFile> & ProvidesDialog {
        let data = image.data, scale = factor.rawValue
        let name = ((image.filename as NSString).deletingPathExtension as String) + "-\(scale)x.png"
        let png = try await pictureJob { try SingleImage.enlarge(data, scale: scale) }
        return .result(value: IntentFile(data: png, filename: name, type: .png), dialog: "The picture is enlarged.")
    }
}

// MARK: Siri phrases

struct BladeShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: RunToolIntent(), phrases: ["Run a tool in \(.applicationName)", "Use \(.applicationName)", "Open a tool in \(.applicationName)"], shortTitle: "Run a Tool", systemImageName: "wrench.and.screwdriver")
        AppShortcut(intent: LookUpDNSIntent(), phrases: ["Look up DNS in \(.applicationName)", "DNS lookup with \(.applicationName)"], shortTitle: "DNS Lookup", systemImageName: "network")
        AppShortcut(intent: CheckCertificateIntent(), phrases: ["Check a certificate with \(.applicationName)", "Check a server certificate in \(.applicationName)"], shortTitle: "Check Certificate", systemImageName: "lock.shield")
        AppShortcut(intent: CheckPortsIntent(), phrases: ["Check ports with \(.applicationName)", "Check open ports in \(.applicationName)"], shortTitle: "Check Ports", systemImageName: "point.3.connected.trianglepath.dotted")
        AppShortcut(intent: RemoveBackgroundIntent(), phrases: ["Remove a background with \(.applicationName)", "Cut out a picture in \(.applicationName)"], shortTitle: "Remove Background", systemImageName: "person.crop.rectangle")
        AppShortcut(intent: EnlargeImageIntent(), phrases: ["Enlarge a picture with \(.applicationName)", "Make a picture bigger in \(.applicationName)"], shortTitle: "Enlarge Image", systemImageName: "arrow.up.left.and.arrow.down.right")
        AppShortcut(intent: LookUpRegistrationIntent(), phrases: ["Look up a domain in \(.applicationName)", "Who owns a domain in \(.applicationName)"], shortTitle: "Domain Lookup", systemImageName: "globe")
    }
}
