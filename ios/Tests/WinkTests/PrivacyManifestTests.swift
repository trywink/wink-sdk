import Foundation
import Testing

@testable import Wink

/// Apple reads this file from the built SDK.
///
/// See https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api
@Test func theBuiltSDKCarriesItsPrivacyManifest() throws {
    let file = try #require(Bundle.module.url(forResource: "PrivacyInfo", withExtension: "xcprivacy"))
    let manifest = try #require(PropertyListSerialization.propertyList(from: Data(contentsOf: file), format: nil) as? [String: Any])
    #expect(manifest["NSPrivacyTracking"] as? Bool == false)
    let uses = try #require(manifest["NSPrivacyAccessedAPITypes"] as? [[String: Any]])
    let reasons = Dictionary(
        uniqueKeysWithValues: uses.map {
            ($0["NSPrivacyAccessedAPIType"] as? String ?? "", $0["NSPrivacyAccessedAPITypeReasons"] as? [String] ?? [])
        }
    )
    #expect(reasons == ["NSPrivacyAccessedAPICategoryFileTimestamp": ["C617.1"], "NSPrivacyAccessedAPICategoryUserDefaults": ["CA92.1"]])
    // What leaves the device, each kind once. Apple rejects a manifest with a value outside its lists.
    let collected = try #require(manifest["NSPrivacyCollectedDataTypes"] as? [[String: Any]])
    #expect(
        collected.map {
            ($0["NSPrivacyCollectedDataType"] as? String ?? "").replacingOccurrences(of: "NSPrivacyCollectedDataType", with: "")
        }
            == ["OtherUserContent", "PhotosorVideos", "AudioData", "DeviceID", "OtherUsageData", "OtherDiagnosticData"]
    )
    for kind in collected {
        #expect(kind["NSPrivacyCollectedDataTypeLinked"] as? Bool == true)
        #expect(kind["NSPrivacyCollectedDataTypeTracking"] as? Bool == false)
        #expect(kind["NSPrivacyCollectedDataTypePurposes"] as? [String] == ["NSPrivacyCollectedDataTypePurposeAppFunctionality"])
    }
}
