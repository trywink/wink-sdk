import Foundation
import WinkProtocol

/// What to show of the connection while it is not known, from what was last shown.
extension Courier {
    /// This device in its channel, also while the pairing is being restored.
    var device: String? {
        guard #available(iOS 26, macOS 26, *) else { return nil }
        return relay?.diagnosticID
    }

    /// Whether it was linked before the app was closed, and nobody has said that it no longer is.
    ///
    /// A failed attempt does not say so.
    var wasLinked: Bool {
        guard #available(iOS 26, macOS 26, *) else { return false }
        return pairing != .revoked && relay?.restoredTools == true
    }

    /// Whether it was linked before the app was closed and has not connected yet.
    var isRestoring: Bool {
        wasLinked && link?.reached != true
    }

    /// Whether Wink Cloud has not answered and the attempt has not failed.
    ///
    /// With no network there is nothing to wait for.
    var isUndecided: Bool {
        guard usesRelay, !networkDown, pairing == .paired || isRestoring else { return false }
        guard let link else { return true }
        return link.reached ? host.connected == nil : link.trying
    }
}

// MARK: - The light

extension Courier {
    /// The light to show.
    func shownLight(now: Date = .now) -> ChannelLight {
        heldLight(now: now)?.light ?? (isUndecided ? .checking : light)
    }

    /// The last light that Wink Cloud confirmed for this device.
    var knownLight: ChannelLight? {
        lastLight?.device == device ? lastLight?.light : nil
    }

    /// Returns the last light that was confirmed, while it is the one to show.
    ///
    /// It is until Wink Cloud answers or the attempt fails, and until the agent has had time to say that it is there.
    func heldLight(now: Date = .now) -> LastLight? {
        guard let lastLight, lastLight.device == device else { return nil }
        if resting || isUndecided { return lastLight }
        guard light == .waitingForStatus, !heardAgent, let link, now.timeIntervalSince(link.since) < LastLight.settlingTime else {
            return nil
        }
        switch lastLight.light {
        case .green, .yellow, .echo: return lastLight
        default: return nil
        }
    }

    /// Keeps the light that is shown, once it is known, for the next time that the app opens.
    func keepLight() {
        if pairing == .revoked {
            forgetWhatWasShown()
            return
        }
        guard pairing == .paired, link?.reached == true, !isUndecided else { return }
        let shown = shownLight()
        let agent = shown == .green ? heldLight()?.agent ?? host.attendance?.agent : nil
        let light = LastLight(light: shown, device: device, agent: agent)
        guard light != lastLight else { return }
        lastLight = light
        keep(light, in: LastLight.file)
    }
}

// MARK: - The panels

extension Courier {
    /// What the panels last heard, when it is of this device and it is still paired.
    var knownPanel: LastPanel? {
        guard pairing != .revoked, let lastPanel, lastPanel.device == device else { return nil }
        return lastPanel
    }

    /// Changes what the panels last heard, and keeps it.
    func remember(_ change: (inout LastPanel) -> Void) {
        guard pairing == .paired, let device else { return }
        var panel = knownPanel ?? LastPanel(device: device)
        change(&panel)
        guard panel != lastPanel else { return }
        lastPanel = panel
        keep(panel, in: LastPanel.file)
    }

    /// Returns what is left of the week: what has just been heard, or what was last kept, and never past the end of its week.
    func weekLeft(heard: WeeklyUsage?, now: Date = .now) -> WeeklyUsage? {
        guard pairing != .revoked, let usage = heard ?? knownPanel?.usage, usage.isCurrent(at: now) else { return nil }
        return usage
    }

    /// Asks Wink Cloud for the names, or saves this device's, and keeps the answer.
    ///
    /// - Throws: What went wrong, or `CancellationError` when another pairing took its place meanwhile.
    @available(iOS 26, macOS 26, *)
    func names(of device: RelayDevice, saving edit: DeviceAliases.Edit? = nil) async throws -> DeviceAliases {
        let names = try await device.aliases(saving: edit)
        guard relay === device else { throw CancellationError() }
        remember { $0.aliases = names }
        return names
    }
}

// MARK: - The files

extension Courier {
    /// Reads what was last shown.
    func readLast() {
        lastLight = read(LastLight.file)
        lastPanel = read(LastPanel.file)
    }

    private func forgetWhatWasShown() {
        lastLight = nil
        lastPanel = nil
        for file in [LastLight.file, LastPanel.file] {
            try? FileManager.default.removeItem(at: record.root.appendingPathComponent(file))
        }
    }

    private func read<Value: Decodable>(_ file: String) -> Value? {
        guard let data = try? Data(contentsOf: record.root.appendingPathComponent(file)) else { return nil }
        return try? JSONDecoder().decode(Value.self, from: data)
    }

    private func keep(_ value: some Encodable, in file: String) {
        try? JSONEncoder().encode(value).write(to: record.root.appendingPathComponent(file), options: .winkAtomic)
    }
}
