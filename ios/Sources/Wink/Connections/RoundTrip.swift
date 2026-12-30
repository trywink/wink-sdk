#if os(iOS)
import Foundation
import WinkProtocol

/// The test that the connections send to a computer without an agent, which answers with the same words.
@available(iOS 26, *)
@MainActor
enum RoundTrip {
    /// How long the answer can take, in seconds.
    private static let longestWait = 45

    /// Sends a test and waits for its answer.
    ///
    /// - Parameters:
    ///   - token: What tells this test from the others.
    ///   - identity: The device that sends it. When it is another, the test ends.
    ///   - cloud: The address of Wink Cloud.
    ///   - patience: How long to wait for the connection before anything is sent, in seconds.
    ///   - say: Gets what to show meanwhile.
    /// - Returns: Whether its own answer came.
    static func run(
        _ token: UUID,
        identity: WinkConnectionStatus.Identity,
        cloud: String,
        patience: Int = 15,
        say: (String) -> Void
    ) async -> Bool {
        func status() -> WinkConnectionStatus? { Wink.connectionStatus(relay: cloud) }

        let courier = Wink.courier
        courier.testingConnection = true
        defer {
            courier.testingConnection = false
            if !courier.hasDeliveryWork { Task { await courier.resumeDelivery() } }
        }
        if courier.resting { await courier.refresh() }
        for _ in 0..<patience where status()?.canTestEcho != true {
            do { try await Task.sleep(for: .seconds(1)) } catch { return false }
        }
        let isReady = status()?.identity == identity && status()?.canTestEcho == true && Startup.enabled
        guard isReady, let original = Wink.courier.sendRoundTrip(token) else {
            say(L("Could not start the test."))
            return false
        }

        say(L("Test queued"))
        for _ in 0..<longestWait {
            guard !Task.isCancelled, status()?.identity == identity else { return false }
            switch progress(of: token, original: original) {
            case .lost:
                say(L("Could not start the test."))
                return false
            case .answered:
                say("")
                return true
            case .failed:
                say(L("The test failed. Try again."))
                return false
            case .received: say(L("Your computer received the test. Waiting for a reply…"))
            case .waiting: break
            }
            try? await Task.sleep(for: .seconds(1))
        }
        guard !Task.isCancelled, status()?.identity == identity else { return false }
        say(L("No confirmation after 45 seconds."))
        return false
    }

    private enum Progress { case lost, waiting, received, answered, failed }

    private static func progress(of token: UUID, original: String) -> Progress {
        guard let id = Wink.courier.roundTripID(for: token, original: original) else { return .lost }

        let reply = try? String(contentsOf: Wink.done.appendingPathComponent(id), encoding: .utf8)
        if reply == "Echo Wink test " + token.uuidString { return .answered }

        let hasFailed = FileManager.default.fileExists(atPath: Wink.failed.appendingPathComponent(id).path)
        if hasFailed { return .failed }
        return Wink.wasReceived(id) ? .received : .waiting
    }
}
#endif
