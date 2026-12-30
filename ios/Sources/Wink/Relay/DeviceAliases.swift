import Foundation

/// The names that the person gave to the account and to this device.
struct DeviceAliases: Codable, Sendable, Equatable {
    let account: Entry
    let device: Entry

    /// A name, with the revision that a change of it must quote.
    struct Entry: Codable, Sendable, Equatable {
        private static let maximumLength = 48

        /// The device, or nil for the account.
        let id: String?
        let alias: String
        let revision: Int

        fileprivate var isValid: Bool { revision >= 0 && alias.unicodeScalars.count <= Self.maximumLength }
    }

    /// A new name for a device.
    struct Edit: Encodable, Sendable, Equatable {
        let device: String
        let revision: Int
        let alias: String
    }

    /// Reads an answer, or fails when it is not about this device in this channel.
    init?(_ answer: RelayAnswer.Aliases, channel: String, deviceID: String) {
        guard answer.channel == channel, let account = answer.account, account.id == nil, account.isValid,
            let devices = answer.devices, devices.count == 1, let device = devices.first, device.id == deviceID, device.isValid
        else { return nil }
        self.account = account
        self.device = device
    }
}
