// swift-tools-version: 6.2
import PackageDescription

// The logic of the Apple app that needs no UIKit, AppKit, WebKit or StoreKit, so it can be unit tested
// with `swift test`: web bundle path resolution, MIME types, the bridge protocol and its dispatcher.
let package = Package(
    name: "BladeKit",
    platforms: [.iOS("18.0"), .macOS("15.0")],
    products: [.library(name: "BladeKit", targets: ["BladeKit"])],
    targets: [
        .target(name: "BladeKit", swiftSettings: [.treatAllWarnings(as: .error)]),
        .testTarget(name: "BladeKitTests", dependencies: ["BladeKit"], swiftSettings: [.treatAllWarnings(as: .error)]),
    ]
)
