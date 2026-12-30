import Foundation

/// What is set for an app in `config.json`, inside Wink's folder.
///
/// Wink ignores the fields that it does not know.
public struct DeviceConfig: Codable, Sendable, Equatable {
    /// The channel that the app belongs to.
    public var channel: String?
    /// The name of the agent, shown until its presence says one.
    public var agent: String?
    /// What goes with every instruction, unless the app itself says otherwise.
    public var metadata: [String: String]?

    /// Creates a configuration.
    public init(channel: String? = nil, agent: String? = nil, metadata: [String: String]? = nil) {
        self.channel = channel
        self.agent = agent
        self.metadata = metadata
    }
}
