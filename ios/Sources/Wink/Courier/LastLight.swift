import Foundation

/// The last light that Wink Cloud confirmed for this device, so that the app never opens in red.
///
/// It is only for the eyes. What is sent, or counts as received, goes by the facts (``Courier/light``).
struct LastLight: Codable, Equatable {
    let light: ChannelLight
    let device: String?
    /// Who was attending, when somebody was.
    var agent: String?

    /// The file is a hidden one of the record, so it goes with the channel that it is from.
    static let file = ".last-light"
    /// How long after the connection the agent's word may take to come, in seconds.
    static let settlingTime: TimeInterval = 10
}

/// What Connections and the Inbox last heard of the plan, the names and the connection, which they show until the network answers again.
struct LastPanel: Codable, Equatable {
    let device: String
    var usage: WeeklyUsage?
    var aliases: DeviceAliases?
    /// When Wink Cloud last answered a check.
    var checked: Date?
    /// When the computer last sent a signed signal.
    var signed: Date?

    static let file = ".last-panel"
}
