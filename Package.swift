// swift-tools-version: 6.0
import PackageDescription

// Wink for iOS apps, and for those of Mac Catalyst: tasks from an app on a device (a text, a capture or a screen recording
// with strokes and voice) to a coding agent, and its answers back. The protocol's documents are a product of their own:
// Wink on the computer builds against them.
//
// This repository holds every Wink SDK: the Swift package is here at the root, where SwiftPM looks for it; the web SDK
// is in web/ and the Swift sources and tests are in ios/. SwiftPM builds only the targets below.
#if os(Linux)
let dependencies: [Package.Dependency] = [.package(url: "https://github.com/apple/swift-crypto.git", exact: "4.5.2")]
let crypto: [Target.Dependency] = [.product(name: "Crypto", package: "swift-crypto")]
#else
let dependencies: [Package.Dependency] = [.package(url: "https://github.com/trywink/wink-transfer.git", exact: "0.1.6")]
let crypto: [Target.Dependency] = []
#endif

let package = Package(
    name: "Wink",
    defaultLocalization: "en",
    platforms: [.iOS(.v17), .macCatalyst(.v17), .macOS(.v14)],
    products: [
        .library(name: "WinkSealed", targets: ["WinkSealed"]),
        // The in-app SDK: link it into a development build and it starts by itself.
        .library(name: "Wink", targets: ["Wink", "WinkLoader"]),
        // The protocol's documents.
        .library(name: "WinkProtocol", targets: ["WinkProtocol"]),
    ],
    dependencies: dependencies,
    targets: [
        .target(name: "WinkSealed", dependencies: crypto + ["WinkProtocol"], path: "ios/Sources/WinkSealed"),
        .testTarget(name: "WinkSealedTests", dependencies: ["WinkSealed", "WinkProtocol"], path: "ios/Tests/WinkSealedTests"),
        .target(name: "WinkProtocol", path: "ios/Sources/WinkProtocol"),
        // Fonts: Inter and Space Grotesk (OFL, licences beside them), registered by Wink for itself.
        .target(
            name: "Wink",
            dependencies: ["WinkProtocol", "WinkSealed", .product(name: "WinkTransfer", package: "wink-transfer")],
            path: "ios/Sources/Wink",
            resources: [.process("Localizable.xcstrings"), .copy("Fonts"), .copy("PrivacyInfo.xcprivacy")]
        ),
        // Runs at load time and starts Wink: the app links the package and writes no code for it.
        .target(name: "WinkLoader", dependencies: ["Wink"], path: "ios/Sources/WinkLoader"),
        .testTarget(name: "WinkProtocolTests", dependencies: ["WinkProtocol"], path: "ios/Tests/WinkProtocolTests"),
        // The overlay's side of the transport, against a transport that lives in the tests only.
        .testTarget(
            name: "WinkTests",
            dependencies: [
                "Wink", "WinkProtocol", "WinkSealed",
                .product(name: "WinkTransfer", package: "wink-transfer"),
            ],
            path: "ios/Tests/WinkTests"
        ),
        // The iOS and the web SDK offer the same controls, texts and icons: checked against ui/ with scripts/.
        .testTarget(name: "ParityTests", path: "ios/Tests/ParityTests"),
    ]
)

#if os(Linux)
// The host shares the protocol and sealing code. The overlay and its loader require Apple frameworks.
package.products.removeAll { $0.name == "Wink" }
package.targets.removeAll { ["Wink", "WinkLoader", "WinkTests", "ParityTests"].contains($0.name) }
#endif
