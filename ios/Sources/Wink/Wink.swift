#if os(iOS)
import UIKit
import WinkProtocol

/// Wink: tasks for a coding agent, given from the app that it works on.
///
/// A mark floats over every screen and sheet of the app. It opens a bar to capture or record the screen, to draw over it, to write or
/// say what to do, and to see what the agent does and answer it.
///
/// There is nothing to call. Where Wink is allowed to run, it starts when the app does (``winkAutostart()``) and goes over its first
/// active window. An app can say more of what is on the screen (``screen(metadata:)``), and give tasks from its own code
/// (``task(_:attachments:view:recording:inReplyTo:)``).
///
/// Everything is kept in ``folder``. What is sent waits in ``outbox`` until the courier hands it to the transport, which seals it for
/// the computer. What comes back is written beside it.
@MainActor
public enum Wink {
    /// Carries the tasks to the computer, and brings back what the agent says.
    static let courier = makeCourier()
    /// What the overlay shows.
    static let state = OverlayState()

    private static var screenMetadata: [String: String] = [:]

    /// Says what is on the screen, for the agent to know where each task comes from.
    ///
    /// Call it whenever that changes. Every task carries the last values, over those of ``config``, and Wink does nothing else with
    /// them. An app that links Wink only in its development builds calls it inside `#if canImport(Wink)`.
    ///
    /// - Parameter metadata: The names and the values, which take the place of the last ones.
    public static func screen(metadata: [String: String]) {
        screenMetadata = metadata
    }

    /// Returns what goes with a task: what the app set for all of them, and what is on the screen.
    static func currentMetadata() -> [String: String]? {
        let metadata = (config.metadata ?? [:]).merging(screenMetadata) { _, onScreen in onScreen }
        return metadata.isEmpty ? nil : metadata
    }
}

// MARK: - Its settings

extension Wink {
    /// What was set for this app: the name of the agent until it says its own, the project, and the metadata of every task.
    public static var config: DeviceConfig {
        decoded(DeviceConfig.self, from: Layout.config) ?? DeviceConfig()
    }

    /// Sets it from the code of the app.
    ///
    /// - Throws: `URLError.unsupportedURL` where Wink does not run, or why it could not be written.
    public static func configure(_ config: DeviceConfig) throws {
        guard Startup.enabled else { throw URLError(.unsupportedURL) }
        let file = folder.appendingPathComponent(Layout.config)
        try WinkProtocol.encoder().encode(config).write(to: file, options: .winkAtomic)
    }

    /// What the agent's side last said of itself, and when.
    public static var presence: Presence? {
        decoded(Presence.self, from: Layout.presence)
    }

    /// When the agent's side last looked for tasks.
    public static var lastListened: Date? { presence?.lastSeen }

    /// What to call the agent: its own name, or the one that was set, or «your agent».
    public static var agentName: String {
        presence?.agent ?? config.agent ?? L("your agent")
    }

    /// Reads a document of the folder, or returns nil if it is not there or cannot be read.
    private static func decoded<Document: Decodable>(_ type: Document.Type, from name: String) -> Document? {
        guard let data = try? Data(contentsOf: folder.appendingPathComponent(name)) else { return nil }
        return try? WinkProtocol.decoder().decode(type, from: data)
    }
}

// MARK: - Starting

/// Puts Wink over the app as soon as it has an active window, where Wink is allowed to run.
///
/// The loader calls it when the app loads.
@_cdecl("wink_autostart")
public func winkAutostart() {
    Task { @MainActor in
        await Startup.prepare()
        guard Startup.enabled else { return }
        let hasActiveScene = UIApplication.shared.connectedScenes.contains { $0.activationState == .foregroundActive }
        if hasActiveScene { Wink.install() }

        let activations = NotificationCenter.default.notifications(named: UIScene.didActivateNotification)
        for await _ in activations.map({ _ in () }) {
            guard Startup.enabled else { return }
            Wink.install()
        }
    }
}
#endif
