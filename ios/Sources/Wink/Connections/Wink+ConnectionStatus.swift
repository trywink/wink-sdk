#if os(iOS)
import Foundation

@available(iOS 26, *)
extension Wink {
    /// Returns how this device is connected.
    ///
    /// - Parameter relay: The address of the Wink Cloud that the app uses.
    /// - Returns: The status, or nil when Wink is off in this app.
    public static func connectionStatus(relay: String) -> WinkConnectionStatus? {
        guard Startup.enabled else { return nil }
        let device = courier.relay
        return WinkConnectionStatus(
            channel: device?.diagnosticChannel,
            matches: device == nil || device?.diagnosticOrigin == relay,
            pairing: courier.pairing,
            reached: courier.link?.reached == true,
            host: courier.host,
            now: Date(),
            deviceID: device?.diagnosticID,
            outdated: courier.link?.outdated == true
        )
    }

    /// Returns whether a Wink Cloud answers at an address.
    ///
    /// Its root has no page: Wink Cloud says so with words of its own, which no other server would use.
    ///
    /// - Parameter relay: The address, with https and without a path.
    /// - Returns: Whether the answer was that of a Wink Cloud.
    public static func cloudReachable(relay: String) async -> Bool {
        guard Startup.enabled, let root = root(of: relay) else { return false }
        let session = RelayDevice.makeSession()
        defer { session.invalidateAndCancel() }

        let request = URLRequest(url: root, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        guard let (body, response) = try? await session.data(for: request) else { return false }
        let isItsOwnAnswer = (response as? HTTPURLResponse)?.statusCode == 404 && response.url == root
        guard isItsOwnAnswer else { return false }

        let answer = try? JSONDecoder().decode([String: String].self, from: body)
        return answer?["error"] == "unknown"
    }

    private static func root(of relay: String) -> URL? {
        guard let url = URL(string: relay + "/"), url.scheme == "https", url.path == "/" else { return nil }
        let isOnlyAnAddress = url.user == nil && url.password == nil && url.query == nil && url.fragment == nil
        return isOnlyAnAddress ? url : nil
    }
}
#endif
