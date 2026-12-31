// swift-tools-version: 6.0
import PackageDescription

#if os(Linux)
let dependencies: [Package.Dependency] = [.package(url: "https://github.com/apple/swift-crypto.git", exact: "4.5.2")]
let crypto: [Target.Dependency] = [.product(name: "Crypto", package: "swift-crypto")]
#else
let dependencies: [Package.Dependency] = []
let crypto: [Target.Dependency] = []
#endif

let package = Package(
    name: "Wink",
    platforms: [.iOS(.v17), .macCatalyst(.v17), .macOS(.v14)],
    products: [
        .library(name: "WinkProtocol", targets: ["WinkProtocol"]),
        .library(name: "WinkSealed", targets: ["WinkSealed"]),
    ],
    dependencies: dependencies,
    targets: [
        .target(name: "WinkProtocol", path: "ios/Sources/WinkProtocol"),
        .target(name: "WinkSealed", dependencies: crypto + ["WinkProtocol"], path: "ios/Sources/WinkSealed"),
    ]
)

#if !os(Linux)
package.products.append(.library(name: "Wink", targets: ["Wink", "WinkLoader"]))
package.targets += [
    .binaryTarget(name: "WinkRuntime", url: "https://github.com/trywink/wink-sdk/releases/download/0.1.0/wink-spm-v0.1.0.zip", checksum: "b4460de782555e5b52372511da680c8c7c88250c0bc92f63a0ca78ad04c6f5f5"),
    .target(name: "Wink", dependencies: ["WinkRuntime"], path: "scripts/release/apple/Facade"),
    .target(name: "WinkLoader", dependencies: ["Wink"], path: "scripts/release/apple/Loader",
            cSettings: [.define("WINK_DEBUG", .when(configuration: .debug))]),
]
#endif
