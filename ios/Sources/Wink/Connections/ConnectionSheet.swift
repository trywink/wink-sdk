#if os(iOS)
import SwiftUI

/// The connections of Wink: what is left of the week, Wink Cloud, the computer and its agent, the account, and a test.
@available(iOS 26, *)
struct WinkConnectionSheet: View {
    /// The address of the Wink Cloud that the app uses.
    let cloud: String
    let onClose: () -> Void
    let size = ConnectionSheetSize()
    @StateObject var pairing = PairingAttempt()
    @State var check = CloudCheck()
    @State var test = RoundTripTest()
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            TimelineView(.periodic(from: .now, by: 1)) { timeline in form(at: timeline.date) }
                .navigationTitle(L("Wink · Connections"))
                .navigationSubtitle(Text(verbatim: "SDK \(RelayDevice.client.split(separator: "/").last ?? "")"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        CloseButton(identifier: "wink.close-connections") { dismiss() }
                            .foregroundStyle(Theme.text)
                            .disabled(pairing.isCommitting)
                    }
                    .sharedBackgroundVisibility(.hidden)
                }
        }
        .interactiveDismissDisabled(pairing.isCommitting)
        .onChange(of: pairing.isShown) { _, isShown in
            if !isShown { pairing.cancel() }
        }
        .onDisappear {
            pairing.cancel()
            onClose()
        }
        // In a sheet of UIKit, `scenePhase` can be `.background` while the sheet is on the screen. These say how the app is.
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)) { _ in
            check.id = nil
        }
        .task(id: check.id) { await checkCloud() }
        .task(id: test.request) { await runTest() }
    }

    private func form(at now: Date) -> some View {
        let status = Wink.connectionStatus(relay: cloud)
        return Form {
            if let status {
                sections(ConnectionSnapshot(status: status, now: now))
            } else {
                Text(L("Wink is disabled in this distribution."))
            }
        }
        .onChange(of: status?.identity) { _, identity in test.keepOnly(for: identity) }
        .onChange(of: status?.canRequestPairing) { _, canRequestPairing in
            if canRequestPairing != true, !pairing.isCommitting { pairing.isShown = false }
        }
        .listSectionSpacing(.compact)
        .tint(Theme.accentText)
        .scrollContentBackground(.hidden)
        .background(Color(uiColor: .systemGroupedBackground).ignoresSafeArea())
        .contentMargins(.bottom, 0, for: .scrollContent)
        .onScrollGeometryChange(for: CGFloat.self) { geometry in
            geometry.contentSize.height + geometry.contentInsets.top
        } action: { _, height in
            size.update(height)
        }
    }

    @ViewBuilder private func sections(_ snapshot: ConnectionSnapshot) -> some View {
        if let usage = shownUsage(in: snapshot) { UsageSection(usage: usage) }
        connectionSection(snapshot)
        accountSection(snapshot)
        testSection(snapshot)
    }
}

// MARK: - The check of Wink Cloud

/// The check that Wink Cloud answers, and what it last said.
struct CloudCheck {
    /// The check on its way or the last one, or nil while the app is not in front.
    var id: UUID?
    /// The check that the user asked for.
    ///
    /// The others change nothing on the screen until they answer.
    private var requestedID: UUID?
    /// The check that got the last answer.
    private var answeredID: UUID?
    /// The last answer.
    ///
    /// It stays while another check is on its way.
    private(set) var isReachable: Bool?
    private(set) var lastConnected: Date?

    var isRunning: Bool { id != nil && answeredID != id }

    var isRunningForUser: Bool { isRunning && requestedID == id }

    mutating func start() { id = UUID() }

    mutating func startForUser() {
        guard !isRunning else { return }
        start()
        requestedID = id
    }

    /// Starts again with a computer that was just paired.
    mutating func startOver() {
        isReachable = nil
        start()
    }

    mutating func finish(_ id: UUID, isReachable: Bool, at date: Date) {
        self.isReachable = isReachable
        answeredID = id
        if isReachable { lastConnected = date }
    }
}

@available(iOS 26, *)
extension WinkConnectionSheet {
    private func checkCloud() async {
        guard let id = check.id else { return }
        let isReachable: Bool
        let courier = Wink.courier
        if let device = courier.relay, device.diagnosticOrigin == cloud, Wink.shownPair == .enrolled {
            _ = await courier.connectedTransport()
            do {
                try await device.snapshot()
                isReachable = true
            } catch {
                isReachable = false
            }
            guard courier.relay === device else { return }
        } else {
            isReachable = await Wink.cloudReachable(relay: cloud)
        }
        guard !Task.isCancelled, check.id == id else { return }

        let now = Date()
        check.finish(id, isReachable: isReachable, at: now)
        if isReachable { Wink.courier.remember { $0.checked = now } }
    }
}
#endif
