import Foundation
import Testing

@testable import Wink

@Test func startupMatrix() throws {
    let key = "WinkEnableTestFlight"
    for value: Any in [false, 0, 1, 1.0, "YES", "true", NSNull(), [true]] {
        #expect(!Startup.allows(.testFlight, info: [key: value]))
    }
    #expect(!Startup.allows(.testFlight, info: [:]))
    for format: PropertyListSerialization.PropertyListFormat in [.xml, .binary] {
        let data = try PropertyListSerialization.data(fromPropertyList: [key: true], format: format, options: 0)
        let info = try #require(PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any])
        #expect(Startup.allows(.testFlight, info: info))
        #expect(!Startup.allows(.store, info: info))
        #expect(!Startup.allows(.unknown, info: info))
    }
}

/// A profile as Apple signs it: its property list between bytes that are not text.
private func profile(_ entitlements: [String: Any]) throws -> Data {
    let plist = try PropertyListSerialization.data(fromPropertyList: ["Entitlements": entitlements], format: .xml, options: 0)
    return Data([0x30, 0x82, 0xff, 0x00]) + plist + Data([0x00, 0xa0, 0xfe])
}

@Test func developmentInstalls() throws {
    let development = try profile(["get-task-allow": true])
    let distribution = try profile(["get-task-allow": false])
    #expect(Startup.allows(.unknown, info: [:], debug: true, profile: development))

    // Either half alone, a distribution archive built in Debug by mistake among them.
    #expect(!Startup.allows(.unknown, info: [:], debug: false, profile: development))
    #expect(!Startup.allows(.unknown, info: [:], debug: true, profile: distribution))
    #expect(!Startup.allows(.unknown, info: [:], debug: true, profile: nil))

    // What Apple names keeps its own rule, whatever the build and its profile say.
    #expect(!Startup.allows(.store, info: ["WinkEnableTestFlight": true], debug: true, profile: development))
    #expect(!Startup.allows(.testFlight, info: [:], debug: true, profile: development))
}

@Test func unreadableProfilesAreNotDevelopment() throws {
    for value: Any in [1, "true", [true]] { #expect(!Startup.isDevelopment(try profile(["get-task-allow": value]))) }
    #expect(!Startup.isDevelopment(try profile([:])))
    #expect(!Startup.isDevelopment(Data()))
    #expect(!Startup.isDevelopment(Data("</plist><?xml".utf8)))
    #expect(!Startup.isDevelopment(try profile(["get-task-allow": true]).dropLast(20)))
}

/// Each cause has its own line.
///
/// The store has none.
@Test func everyCauseSaysItsOwn() throws {
    let development = try profile(["get-task-allow": true])
    let on = ["WinkEnableTestFlight": true]
    // Before iOS 26, whatever the rest.
    for source in [Startup.Distribution.testFlight, .unknown] {
        #expect(Startup.reason(source, current: false, info: on, debug: true, profile: development) == .oldSystem)
    }
    #expect(Startup.reason(.testFlight, info: [:]) == .keyMissing)
    for value: Any in ["YES", 1, false] { #expect(Startup.reason(.testFlight, info: ["WinkEnableTestFlight": value]) == .keyNotTrue) }
    #expect(Startup.reason(.unknown, info: on, debug: false, profile: development) == .releaseBuild)
    #expect(Startup.reason(.unknown, info: on, debug: true, profile: nil) == .notDevelopment)
    for current in [true, false] {
        #expect(Startup.reason(.store, current: current, info: on, debug: true, profile: development) == .store)
    }
    #expect(Startup.reason(.testFlight, info: on) == nil)
    #expect(Startup.reason(.unknown, info: [:], debug: true, profile: development) == nil)
    let texts = Startup.Reason.allCases.map(\.text)
    #expect(Startup.Reason.store.text == nil)
    #expect(Set(texts.compactMap { $0 }).count == texts.count - 1)
}

#if targetEnvironment(macCatalyst)
@Test func aMacNeedsADebugBuildSignedToRun() {
    #expect(Startup.macReason(current: true, debug: true, isDebuggable: true) == nil)
    #expect(Startup.macReason(current: true, debug: true, isDebuggable: false) == .notDebuggable)
    for isDebuggable in [true, false] {
        #expect(Startup.macReason(current: true, debug: false, isDebuggable: isDebuggable) == .releaseBuildOnMac)
        #expect(Startup.macReason(current: false, debug: true, isDebuggable: isDebuggable) == .oldMac)
    }
}
#endif

@Test @MainActor func theCauseIsSaidOncePerStart() {
    var lines: [String] = []
    for reason in [nil, .store, .keyMissing, .keyMissing, .oldSystem] as [Startup.Reason?] { Startup.tell(reason) { lines.append($0) } }
    #expect(lines == ["Wink did not start: this TestFlight build has no WinkEnableTestFlight in its Info.plist."])
}

#if !targetEnvironment(macCatalyst) && (!os(iOS) || !targetEnvironment(simulator) || !DEBUG)
@Test @MainActor func unverifiedHostStaysOff() {
    #expect(!Startup.enabled)
}
#endif

#if os(iOS) && !targetEnvironment(macCatalyst) && canImport(MarketplaceKit)
import MarketplaceKit

@Test @MainActor func appleSources() {
    guard #available(iOS 26, *) else { return }
    #expect(Startup.classify(.appStore) == .store)
    #expect(Startup.classify(.testFlight) == .testFlight)
    for source: AppDistributor? in [nil, .other, .web, .marketplace("example")] {
        #expect(Startup.classify(source) == .unknown)
    }
    #if targetEnvironment(simulator) && DEBUG
    #expect(Startup.enabled)
    #endif
}
#endif
