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
    .binaryTarget(name: "WinkRuntime", url: "https://github.com/trywink/wink-sdk/releases/download/0.1.3/wink-spm-v0.1.3.zip", checksum: "506f44541fda242da6b3c529e8bd452fabd8d4cda147e72522128b14805d0182"),
    .target(name: "Wink", dependencies: ["WinkRuntime"], path: "scripts/release/apple/Facade"),
    .target(name: "WinkLoader", dependencies: ["Wink"], path: "scripts/release/apple/Loader",
            cSettings: [.define("WINK_DEBUG", .when(configuration: .debug))]),
]
#endif
