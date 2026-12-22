import BladeKit
import SwiftUI
import UniformTypeIdentifiers

/// One tool: its input, its options as native controls, and the result. Text tools run as you type; file and folder tools run on the
/// button. Everything runs in the engine; nothing here is a web page.
struct ToolView: View {
    let model: AppModel
    let tool: ToolInfo

    #if DEBUG
    /// QA hook (like BladeStartTool): the store screenshots start a tool with this text already in the input, so no keyboard is needed. The environment variable carries text a launch argument would parse as a property list (JSON).
    @State private var input = ProcessInfo.processInfo.environment["BLADE_START_INPUT"] ?? UserDefaults.standard.string(forKey: "BladeStartInput") ?? ""
    #else
    @State private var input = ""
    #endif
    @State private var values: [String: ToolInfo.Scalar] = [:]
    @State private var picked: [PickedFile] = []
    @State private var preparing = false
    @State private var importing = false
    @State private var state: RunState = .idle
    @State private var runTask: Task<Void, Never>?
    @State private var exporting: ResultFile?

    enum RunState: Equatable { case idle, running, done(String?, [ResultFile]), failed(String) }

    private var locked: Bool { model.isLocked(tool) }
    private var takesFiles: Bool { tool.input == "file" || tool.input == "files" }
    /// Text tools run as you type; file, folder, page-fetching and network tools run on the button (a half-typed address or host must not be sent anywhere).
    private var live: Bool { !takesFiles && !tool.folder && !locked && tool.web == nil && !tool.id.hasPrefix("native-") }

    var body: some View {
        Form {
            Section {
                Text(tool.desc).foregroundStyle(.secondary)
                if locked { lockCard }
            }
            if tool.input == "text" {
                Section {
                    TextEditor(text: $input)
                        .font(.system(.body, design: .monospaced))
                        .frame(minHeight: 140)
                        .accessibilityIdentifier("tool-input")
                        .autocorrectionDisabledIfAvailable()
                } header: {
                    Text("Input")
                } footer: {
                    if tool.web != nil { Text("Type a page address, a host or an IP and Blade fetches it for you, or paste the source here.") }
                }
            }
            if takesFiles {
                Section(tool.input == "files" ? "Files" : "File") {
                    ForEach(picked) { file in
                        Label { Text(file.name); Text(Self.size(file.size)).foregroundStyle(.secondary) } icon: { Image(systemName: "doc") }
                    }
                    if preparing { ProgressView().controlSize(.small) }
                    Button(picked.isEmpty ? "Choose…" : "Choose different…") { importing = true }.accessibilityIdentifier("choose-files")
                }
            }
            // Every tool has a Run button. Text tools also run as you type; the button runs them on demand (and says what is missing).
            Section {
                Button { start(explicit: true) } label: {
                    HStack { Text(tool.folder ? "Choose a folder and run" : "Run"); if state == .running { Spacer(); ProgressView().controlSize(.small) } }
                }
                .disabled(locked || state == .running || (takesFiles && picked.isEmpty))
                .accessibilityIdentifier("run")
            }
            // The result sits right under the input, so it is on screen without scrolling past the options.
            resultSection
            if !tool.options.isEmpty {
                Section("Options") {
                    ForEach(tool.options) { option in OptionRow(option: option, value: binding(option)) }
                }
            }
        }
        .formStyle(.grouped)
        .scrollDismissesKeyboard(.immediately)
        .navigationTitle(tool.name)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItem {
                Button { model.toggleFavorite(tool.id) } label: { Image(systemName: model.isFavorite(tool.id) ? "star.fill" : "star") }
                    .accessibilityLabel(model.isFavorite(tool.id) ? "Remove from Favorites" : "Add to Favorites")
                    .accessibilityIdentifier("favorite")
            }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: Self.types(for: tool.accept), allowsMultipleSelection: tool.input == "files") { result in
            if case .success(let urls) = result { load(urls) }
        }
        .fileExporter(isPresented: Binding(get: { exporting != nil }, set: { if !$0 { exporting = nil } }),
                      document: exporting.map { RawDocument(data: $0.data) }, contentType: .data, defaultFilename: exporting?.name) { _ in exporting = nil }
        .onAppear {
            seedDefaults()
            if tool.input == "none" && live { start() }
        }
        .onAppear { if live && !input.isEmpty { schedule() } }
        .onChange(of: input) { _, _ in PlansOffer.startedSomething(); if live { schedule() } }
        .onChange(of: values) { _, _ in if live { schedule() } }
        .onDisappear {
            guard case .done = state else { return }
            PlansOffer.finishedSomething()
            PlansOffer.calmMoment()
        }
        .onChange(of: model.isPro) { _, _ in if live && (tool.input == "none" || !input.isEmpty) { start() } }
    }

    // MARK: Pieces

    private var lockCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("This tool is part of Blade Pro", systemImage: "lock.fill").font(.headline)
            Text("Blade Pro unlocks the native tools and the heavy conversion tools. It is optional, and it helps fund new tools and keeping the app working on new systems.")
                .font(.callout).foregroundStyle(.secondary)
            Button("See plans") { model.showPlans() }.buttonStyle(.borderedProminent).accessibilityIdentifier("unlock-pro")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("pro-lock")
    }

    @ViewBuilder private var resultSection: some View {
        switch state {
        case .idle, .running: EmptyView()
        case .failed(let message):
            Section("Problem") { Text(message).foregroundStyle(.red).textSelection(.enabled).accessibilityIdentifier("tool-error") }
        case .done(let text, let files):
            if let text {
                Section("Result") {
                    ResultText(text: text)
                    HStack {
                        Button("Copy") { Clipboard.copy(text) }.accessibilityIdentifier("copy")
                        ShareLink(item: text)
                    }
                }
            }
            if !files.isEmpty {
                Section(files.count == 1 ? "Result file" : "Result files") {
                    ForEach(files) { file in
                        VStack(alignment: .leading, spacing: 6) {
                            if file.type.hasPrefix("image/"), let image = PlatformImage.make(file.data) { image.resizable().scaledToFit().frame(maxHeight: 220) }
                            HStack {
                                Label { Text(file.name); Text(Self.size(file.data.count)).foregroundStyle(.secondary) } icon: { Image(systemName: "doc") }
                                Spacer()
                                Button("Save…") { exporting = file }.accessibilityIdentifier("save-\(file.name)")
                                if let url = file.shareURL { ShareLink(item: url) }
                            }
                        }
                    }
                }
                .accessibilityIdentifier("tool-files")
            }
        }
    }

    // MARK: Running

    private func binding(_ option: ToolInfo.Option) -> Binding<ToolInfo.Scalar> {
        Binding(get: { values[option.id] ?? option.default ?? .string("") }, set: { values[option.id] = $0 })
    }

    private func seedDefaults() {
        for o in tool.options where values[o.id] == nil { if let d = o.default { values[o.id] = d } }
    }

    private func schedule() {
        runTask?.cancel()
        runTask = Task {
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            await run()
        }
    }

    private func start(explicit: Bool = false) { if explicit { PlansOffer.startedSomething() }; runTask?.cancel(); runTask = Task { await run(explicit: explicit) } }

    private func run(explicit: Bool = false) async {
        // A page tool can run from its own "page address" option with nothing typed.
        var pageOption = false
        if case .string(let address)? = values["url"] { pageOption = tool.web != nil && !address.trimmingCharacters(in: .whitespaces).isEmpty }
        if tool.input == "text" && input.isEmpty && !pageOption {
            state = explicit ? .failed(String(localized: "Type or paste something into Input first.")) : .idle
            return
        }
        guard !locked else { return }
        state = .running
        var options: [String: Any] = [:]
        for (k, v) in values {
            switch v { case .bool(let b): options[k] = b; case .number(let n): options[k] = n; case .string(let s): options[k] = s }
        }
        do {
            let out = takesFiles
                ? try await model.engine.runFiles(tool: tool.id, files: picked.map { ($0.name, $0.type, $0.url) }, options: options)
                : try await model.engine.runNative(tool: tool.id, input: input, files: [], options: options)
            if Task.isCancelled { return }
            state = .done(out.text, out.files.map { ResultFile(name: $0.name, type: $0.type, data: $0.data) })
        } catch {
            if Task.isCancelled { return }
            state = .failed(Self.message(error))
        }
    }

    /// The chosen files are copied (a clone on the same volume, so quick even for a big movie) into the app's own temporary folder, so they stay readable while the tool runs.
    private func load(_ urls: [URL]) {
        preparing = true
        Task {
            let copies: [PickedFile] = await Task.detached {
                var files: [PickedFile] = []
                for url in urls {
                    let scoped = url.startAccessingSecurityScopedResource()
                    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("blade-in-\(UUID().uuidString)", isDirectory: true)
                    let copy = dir.appendingPathComponent(url.lastPathComponent)
                    do { try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true); try FileManager.default.copyItem(at: url, to: copy) } catch { continue }
                    let size = (try? copy.resourceValues(forKeys: [.fileSizeKey]).fileSize).flatMap { $0 } ?? 0
                    files.append(PickedFile(name: url.lastPathComponent, type: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "", url: copy, size: size))
                }
                return files
            }.value
            for old in picked { try? FileManager.default.removeItem(at: old.url.deletingLastPathComponent()) }
            picked = copies
            preparing = false
            state = .idle
            if live { start() }
        }
    }

    // MARK: Helpers

    /// What the person reads. The engine's failures carry their own text; anything else falls back to the system's.
    static func message(_ error: any Error) -> String {
        if let e = error as? IntentFailure {
            if case .failed(let text) = e { return text }
            return String(localized: e.localizedStringResource)
        }
        return (error as? any LocalizedError)?.errorDescription ?? error.localizedDescription
    }

    static func size(_ bytes: Int) -> String { ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file) }

    /// `.pdf,image/*` from the tool into types the file picker understands; anything unknown means any file.
    static func types(for accept: String?) -> [UTType] {
        guard let accept, !accept.isEmpty else { return [.item] }
        let list = accept.split(separator: ",").compactMap { part -> UTType? in
            let p = part.trimmingCharacters(in: .whitespaces)
            if p.hasPrefix(".") { return UTType(filenameExtension: String(p.dropFirst())) }
            switch p {
            case "image/*": return .image
            case "audio/*": return .audio
            case "video/*": return .movie
            case "text/*": return .text
            default: break
            }
            return UTType(mimeType: p)
        }
        return list.isEmpty ? [.item] : list
    }
}

struct PickedFile: Identifiable, Sendable { let id = UUID(); let name: String; let type: String; let url: URL; let size: Int }

struct ResultFile: Identifiable, Equatable {
    let id = UUID(); let name: String; let type: String; let data: Data
    /// A temporary copy for the share sheet.
    var shareURL: URL? {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(id.uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent(name)
        return (try? data.write(to: url)) == nil ? nil : url
    }
}

struct RawDocument: FileDocument {
    static let readableContentTypes: [UTType] = [.data]
    let data: Data
    init(data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}

// MARK: Option controls

struct OptionRow: View {
    let option: ToolInfo.Option
    @Binding var value: ToolInfo.Scalar

    var body: some View {
        switch option.type {
        case "bool":
            Toggle(option.label, isOn: Binding(get: { if case .bool(let b) = value { b } else { false } }, set: { value = .bool($0) }))
                .accessibilityIdentifier("opt-\(option.id)")
        case "select":
            Picker(option.label, selection: Binding(get: { text }, set: { value = .string($0) })) {
                ForEach(option.choices ?? [], id: \.self) { Text($0).tag($0) }
            }
            .accessibilityIdentifier("opt-\(option.id)")
        case "range":
            VStack(alignment: .leading) {
                HStack { Text(option.label); Spacer(); Text(number.formatted()).foregroundStyle(.secondary) }
                Slider(value: Binding(get: { number }, set: { value = .number($0) }), in: (option.min ?? 0)...max(option.max ?? 100, (option.min ?? 0) + 1), step: option.step ?? 1)
                    .accessibilityIdentifier("opt-\(option.id)")
            }
        case "int", "number":
            HStack {
                Text(option.label)
                Spacer()
                TextField(option.label, value: Binding(get: { number }, set: { value = .number($0) }), format: .number)
                    .multilineTextAlignment(.trailing).frame(maxWidth: 140)
                    #if os(iOS)
                    .keyboardType(option.type == "int" ? .numberPad : .decimalPad)
                    #endif
                    .accessibilityIdentifier("opt-\(option.id)")
            }
        case "color":
            ColorPicker(option.label, selection: Binding(get: { Color(hex: text) ?? .blue }, set: { value = .string($0.hexString) }), supportsOpacity: false)
                .accessibilityIdentifier("opt-\(option.id)")
        case "textarea":
            VStack(alignment: .leading) {
                Text(option.label).font(.subheadline)
                TextEditor(text: Binding(get: { text }, set: { value = .string($0) })).font(.system(.body, design: .monospaced)).frame(minHeight: 80)
                    .accessibilityIdentifier("opt-\(option.id)")
            }
        default:
            TextField(option.label, text: Binding(get: { text }, set: { value = .string($0) }), prompt: option.placeholder.map { Text($0) })
                .accessibilityIdentifier("opt-\(option.id)")
        }
    }

    private var text: String {
        switch value { case .string(let s): s; case .number(let n): n.formatted(.number.grouping(.never)); case .bool(let b): b ? "true" : "false" }
    }
    private var number: Double {
        switch value { case .number(let n): n; case .string(let s): Double(s) ?? 0; case .bool(let b): b ? 1 : 0 }
    }
}

extension Color {
    init?(hex: String) {
        var s = hex.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("#") { s.removeFirst() }
        if s.count == 3 { s = s.map { "\($0)\($0)" }.joined() }
        guard s.count == 6, let n = UInt32(s, radix: 16) else { return nil }
        self.init(red: Double((n >> 16) & 255) / 255, green: Double((n >> 8) & 255) / 255, blue: Double(n & 255) / 255)
    }

    var hexString: String {
        let c = resolve(in: EnvironmentValues())
        func b(_ f: Float) -> Int { Int((max(0, min(1, f)) * 255).rounded()) }
        return String(format: "#%02x%02x%02x", b(c.red), b(c.green), b(c.blue))
    }
}

extension View {
    @ViewBuilder func autocorrectionDisabledIfAvailable() -> some View {
        #if os(iOS)
        self.autocorrectionDisabled().textInputAutocapitalization(.never)
        #else
        self.autocorrectionDisabled()
        #endif
    }
}

enum Clipboard {
    static func copy(_ text: String) {
        #if os(iOS)
        UIPasteboard.general.string = text
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #endif
    }
}

enum PlatformImage {
    static func make(_ data: Data) -> Image? {
        #if os(iOS)
        UIImage(data: data).map(Image.init(uiImage:))
        #else
        NSImage(data: data).map(Image.init(nsImage:))
        #endif
    }
}


/// A report (headings, findings, lists) is drawn as formatted text; anything else (hashes, code, converted data) stays monospaced.
struct ResultText: View {
    let text: String

    var body: some View {
        if let blocks = ResultFormat.blocks(text) {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in draw(block) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .textSelection(.enabled)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(Text(ResultFormat.tidy(text)))
            .accessibilityIdentifier("tool-output")
        } else {
            Text(text.isEmpty ? " " : text).font(.system(.body, design: .monospaced)).textSelection(.enabled)
                .accessibilityIdentifier("tool-output")
        }
    }

    @ViewBuilder private func draw(_ block: ResultBlock) -> some View {
        switch block {
        case .title(let t): Text(t).font(.title3.bold()).padding(.bottom, 2)
        case .heading(let t): Text(t).font(.headline).padding(.top, 8)
        case .finding(let sev, let t):
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: Self.symbol(sev)).foregroundStyle(Self.color(sev)).frame(width: 18)
                Text(t).fixedSize(horizontal: false, vertical: true)
            }
        case .detail(let t): Text(t).font(.callout).foregroundStyle(.secondary).padding(.leading, 26).fixedSize(horizontal: false, vertical: true)
        case .bullet(let t, let level):
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text("•").foregroundStyle(.secondary)
                Text(t).font(level > 0 ? .callout : .body).fixedSize(horizontal: false, vertical: true)
            }.padding(.leading, level > 0 ? 26 : 0)
        case .row(let cells):
            VStack(alignment: .leading, spacing: 1) {
                Text(cells.first ?? "").font(.subheadline.weight(.semibold))
                if cells.count > 1 { Text(cells.dropFirst().joined(separator: " · ")).font(.callout).foregroundStyle(.secondary) }
            }.fixedSize(horizontal: false, vertical: true)
        case .line(let t): Text(t).fixedSize(horizontal: false, vertical: true)
        }
    }

    private static func symbol(_ s: ResultBlock.Severity) -> String {
        switch s { case .problem: "xmark.circle.fill"; case .warning: "exclamationmark.triangle.fill"; case .note: "info.circle.fill"; case .pass: "checkmark.circle.fill" }
    }
    private static func color(_ s: ResultBlock.Severity) -> Color {
        switch s { case .problem: .red; case .warning: .pink; case .note: .blue; case .pass: .green }
    }
}
