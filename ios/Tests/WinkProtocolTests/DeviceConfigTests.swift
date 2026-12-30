import Foundation
import Testing

@testable import WinkProtocol

struct DeviceConfigTests {
    @Test func itIgnoresTheFieldsThatItDoesNotKnow() throws {
        let config = try decode(DeviceConfig.self, #"{"channel":"example-iphone","agent":"My agent","token":"t"}"#)
        #expect(config.channel == "example-iphone")
        #expect(config.agent == "My agent")
        #expect(try !encode(config).contains("token"))
    }
}
