// swift-tools-version: 6.0
import PackageDescription
import Foundation

let packageDirectory = URL(fileURLWithPath: #filePath).deletingLastPathComponent().path
let tdlibDirectory = "\(packageDirectory)/Vendor/TDLib/lib"
let tdlibIncludeDirectory = "\(packageDirectory)/Sources/CTDLib/include"

let package = Package(
    name: "MorganCRMWeb",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "MorganCRMWebServer", targets: ["MorganCRMWebServer"])
    ],
    dependencies: [
        .package(url: "https://github.com/hummingbird-project/hummingbird.git", from: "2.0.0"),
        .package(url: "https://github.com/hummingbird-project/hummingbird-websocket.git", from: "2.0.0"),
        // Already resolved through Hummingbird; named directly so the server can
        // close its WebSockets on shutdown instead of waiting on them forever.
        .package(url: "https://github.com/swift-server/swift-service-lifecycle", from: "2.12.0")
    ],
    targets: [
        .systemLibrary(name: "CTDLib", path: "Sources/CTDLib"),
        .systemLibrary(name: "CSQLite", path: "Sources/CSQLite"),
        .target(
            name: "MorganCRMWebCore",
            dependencies: [
                .product(name: "Hummingbird", package: "hummingbird"),
                .product(name: "HummingbirdWebSocket", package: "hummingbird-websocket"),
                .product(name: "ServiceLifecycle", package: "swift-service-lifecycle"),
                "CTDLib",
                "CSQLite"
            ],
            path: "Sources/MorganCRMWebCore",
            swiftSettings: [
                .unsafeFlags(["-Xcc", "-I", "-Xcc", tdlibIncludeDirectory])
            ]
        ),
        .executableTarget(
            name: "MorganCRMWebServer",
            dependencies: ["MorganCRMWebCore"],
            path: "Sources/MorganCRMWebServer",
            swiftSettings: [
                .unsafeFlags(["-Xcc", "-I", "-Xcc", tdlibIncludeDirectory])
            ],
            linkerSettings: [
                .unsafeFlags([
                    "-L\(tdlibDirectory)",
                    "-ltdjson.1.8.67",
                    "-Xlinker", "-rpath",
                    "-Xlinker", tdlibDirectory
                ])
            ]
        ),
        .testTarget(
            name: "MorganCRMWebCoreTests",
            dependencies: ["MorganCRMWebCore"],
            swiftSettings: [
                .unsafeFlags(["-Xcc", "-I", "-Xcc", tdlibIncludeDirectory])
            ],
            linkerSettings: [
                .unsafeFlags([
                    "-L\(tdlibDirectory)",
                    "-ltdjson.1.8.67",
                    "-Xlinker", "-rpath",
                    "-Xlinker", tdlibDirectory
                ])
            ]
        )
    ],
    swiftLanguageModes: [.v5]
)
