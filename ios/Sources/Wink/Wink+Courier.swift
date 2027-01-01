#if os(iOS)
import Network
import UIKit
import WinkProtocol

// MARK: - Pairing

extension Wink {
    private static var isPairing = false

    /// Pairs this device with a computer, from the invitation that the computer gave.
    ///
    /// This device pairs with one project at a time. Unpair it before switching projects on the same Wink Cloud.
    /// Pairing again deletes the previous project’s data from this app.
    ///
    /// - Parameters:
    ///   - reference: The invitation. It can be used once, and is never saved.
    ///   - relay: The address of Wink Cloud.
    ///   - name: What the computer will call this device.
    /// - Throws: Why it could not be paired.
    @available(iOS 26, *)
    public static func pair(reference: String, relay: String, name: String) async throws {
        guard Startup.enabled else { throw URLError(.unsupportedURL) }
        guard !isPairing else { throw URLError(.resourceUnavailable) }
        isPairing = true
        defer { isPairing = false }
        try await courier.pair(reference, relay: relay, name: name, link: pairingFolder)
    }

    /// Where the pairing is kept.
    private static var pairingFolder: URL { subfolder(".relay") }
}

// MARK: - Making the courier

extension Wink {
    private static let network = NWPathMonitor()

    /// Makes the courier of the overlay, with the pairing that this device had.
    static func makeCourier() -> Courier {
        let courier = Courier(folder: folder)
        courier.presentsOverlay = true
        // Before the pairing is restored, which can end a change of channel that was cut short.
        courier.recordReplaced = { state.leaveChannel() }
        if Startup.enabled, #available(iOS 26, *) { restorePairing(of: courier) }
        followNetwork()

        courier.stamp = { stamp(&$0) }
        courier.changed = { state.reload() }
        courier.activityChanged = { state.reload() }
        return courier
    }

    @available(iOS 26, *)
    private static func restorePairing(of courier: Courier) {
        let wasUploading = FileManager.default.fileExists(atPath: RelayPartUploader.directory.path)
        if wasUploading {
            Task { try? await RelayPartUploader.shared.recover() }
        }
        courier.restore(from: pairingFolder)
        courier.clearLeftovers()
        Task { @MainActor in
            await courier.setDeliveryActive(Startup.enabled && UIApplication.shared.applicationState == .active)
        }
        followApplication()
    }

    /// Says in an instruction which app and which device it comes from, and what is on the screen.
    private static func stamp(_ instruction: inout Instruction) {
        let info = Bundle.main.infoDictionary
        instruction.app = .init(
            bundleId: Bundle.main.bundleIdentifier,
            name: info?["CFBundleDisplayName"] as? String ?? info?["CFBundleName"] as? String,
            version: info?["CFBundleShortVersionString"] as? String,
            build: info?["CFBundleVersion"] as? String
        )
        instruction.device = .init(
            model: deviceModel,
            system: deviceSystem,
            locale: Locale.current.identifier
        )
        instruction.metadata = currentMetadata()
    }

    #if targetEnvironment(macCatalyst)
    /// The system of this Mac, for which UIKit gives that of an iPad.
    private static var deviceSystem: String {
        let version = ProcessInfo.processInfo.operatingSystemVersion
        return "macOS \(version.majorVersion).\(version.minorVersion)"
    }

    /// The model of this Mac, as Apple numbers them: `Mac16,1`.
    private static var deviceModel: String {
        var size = 0
        sysctlbyname("hw.model", nil, &size, nil, 0)
        var name = [UInt8](repeating: 0, count: size)
        sysctlbyname("hw.model", &name, &size, nil, 0)
        return String(decoding: name.prefix { $0 != 0 }, as: UTF8.self)
    }
    #else
    private static var deviceSystem: String { "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion)" }

    /// The model of this device, as Apple numbers them: `iPhone17,1`.
    private static var deviceModel: String {
        var system = utsname()
        uname(&system)
        return withUnsafeBytes(of: &system.machine) { name in String(decoding: name.prefix { $0 != 0 }, as: UTF8.self) }
    }
    #endif
}

// MARK: - What the courier has to know

extension Wink {
    private static func followNetwork() {
        network.pathUpdateHandler = { path in
            let isDown = path.status == .unsatisfied
            Task { @MainActor in courier.networkDown = isDown }
        }
        network.start(queue: .main)
    }

    @available(iOS 26, *)
    private static func followApplication() {
        let events = [
            UIApplication.didBecomeActiveNotification,
            UIApplication.didEnterBackgroundNotification,
            UIApplication.protectedDataDidBecomeAvailableNotification,
        ]
        for event in events {
            NotificationCenter.default.addObserver(forName: event, object: nil, queue: .main) { _ in
                Task { @MainActor in await applicationChanged(event) }
            }
        }
    }

    /// Connects while the app is active, and lets go when it is not.
    @available(iOS 26, *)
    private static func applicationChanged(_ event: Notification.Name) async {
        let isLeaving = event == UIApplication.didEnterBackgroundNotification
        // When the app started, the device could still be locked, and the keys out of reach.
        if Startup.enabled, !isLeaving, courier.transport == nil, !isPairing { courier.restore(from: pairingFolder) }

        let isActive = Startup.enabled && !isLeaving && UIApplication.shared.applicationState == .active
        if !isActive { await courier.setDeliveryActive(false) }
        if event != UIApplication.protectedDataDidBecomeAvailableNotification { await courier.relay?.foreground(isActive, resume: false) }
        if isActive { await courier.setDeliveryActive(true) }
    }
}
#endif
