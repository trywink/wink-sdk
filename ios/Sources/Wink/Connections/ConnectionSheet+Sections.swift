#if os(iOS)
import SwiftUI

// MARK: - Connection

@available(iOS 26, *)
extension WinkConnectionSheet {
    /// Wink Cloud, the computer and its agent.
    func connectionSection(_ snapshot: ConnectionSnapshot) -> some View {
        let peers = snapshot.status.peers(held: snapshot.held)
        let cached = Wink.courier.resting
        return Section {
            if cached, snapshot.isLinked, check.isReachable != false {
                ConnectionRow(title: "Wink Cloud", detail: snapshot.held == nil ? L("Not updated") : L("Connected"), light: .off)
            } else {
                cloudRow(snapshot.status).listRowSeparator(.visible, edges: .bottom)
            }
            computerRow(peers.computer)
                .listRowSeparator(.visible, edges: .bottom)
            agentRow(peers.agent)
            if let end = Wink.courier.blockedUntil, end > snapshot.now {
                Text(end == .distantFuture ? L("Blocked") : L("Blocked until \(end.formatted(date: .abbreviated, time: .shortened))"))
            }
            if let usage = snapshot.panel?.usage, !usage.isCurrent(at: snapshot.now) { Text(L("Balance not updated")) }
        } header: {
            HStack {
                Text(L("Connection"))
                Spacer()
                if let date = snapshot.panel?.checked ?? check.lastConnected {
                    let time = Self.time(of: date, now: snapshot.now)
                    Text(verbatim: time)
                        .font(.footnote)
                        .monospacedDigit()
                        .accessibilityLabel(L("Last connection"))
                        .accessibilityValue(time)
                } else if cached {
                    Text(L("Not updated"))
                }
            }
        }
    }

    @ViewBuilder private func cloudRow(_ status: WinkConnectionStatus) -> some View {
        let courier = Wink.courier
        let row = CloudRow(
            state: status.cloudState(
                checking: check.isRunning,
                undecided: courier.isUndecided,
                known: courier.knownLight != nil,
                restored: courier.wasLinked,
                reachable: check.isReachable
            )
        )
        if status.canRequestPairing {
            PairingButton(attempt: pairing, cloud: cloud, warnings: pairingWarnings(status.pair), row: row) { check.startOver() }
        } else {
            row
        }
    }

    private func pairingWarnings(_ pair: WinkConnectionStatus.Pair) -> [String] {
        var warnings: [String] = []
        if pair == .otherRelay {
            warnings.append(L("This app now uses another Wink Cloud. Pairing it replaces the previous pairing."))
        }
        let replacesChannel = pair == .otherRelay || pair == .revoked
        if replacesChannel, Wink.courier.hasUnsent {
            warnings.append(L("Pairing another channel deletes the previous one’s tasks from this app, including what you have not sent."))
        }
        return warnings
    }

    private func computerRow(_ computer: WinkConnectionStatus.Computer) -> some View {
        switch computer {
        case .verified: ConnectionRow(title: L("Computer"), detail: L("Verified"), light: Wink.courier.resting ? .off : .good)
        case .disconnected: ConnectionRow(title: L("Computer"), detail: L("Disconnected"), light: .off)
        case .unknown: ConnectionRow(title: L("Computer"), detail: L("Unknown"), light: .unsure)
        }
    }

    private func agentRow(_ agent: WinkConnectionStatus.Agent) -> some View {
        switch agent {
        case .attending(let name):
            ConnectionRow(title: L("Agent"), detail: name ?? L("Available"), light: Wink.courier.resting ? .off : .good)
        case .echo: ConnectionRow(title: L("Agent"), detail: L("Echo · no AI"), light: .unsure)
        case .nobody: ConnectionRow(title: L("Agent"), detail: L("No agent"), light: .unsure)
        case .unknown: ConnectionRow(title: L("Agent"), detail: L("Unknown"), light: .unsure)
        }
    }

    /// Returns a time, with its day when it was not today.
    private static func time(of date: Date, now: Date) -> String {
        let time = Date.FormatStyle(locale: Wink.dateLocale()).hour().minute()
        let isToday = Calendar.current.isDate(date, inSameDayAs: now)
        return date.formatted(isToday ? time : time.month(.abbreviated).day())
    }
}

// MARK: - Account

@available(iOS 26, *)
extension WinkConnectionSheet {
    /// The channel, the names and this device.
    func accountSection(_ snapshot: ConnectionSnapshot) -> some View {
        let status = snapshot.status
        return Section {
            if let channel = status.channel {
                IdentifierRow(kind: .channel, value: channel).id(channel)
            } else {
                LabeledContent(L("Channel")) { Text(verbatim: "—") }
            }
            if status.outdated {
                note(L("This app has an older version of Wink that Wink Cloud no longer takes. Update the app."))
            }
            if status.pair == .pending, !Wink.courier.isRestoring {
                note(L("Waiting for your computer to confirm pairing before sending tasks."))
            } else if let identity = snapshot.identity {
                VStack(alignment: .leading, spacing: 0) {
                    ConnectionAliases(cloud: cloud, identity: identity, saved: snapshot.panel?.aliases)
                    IdentifierRow(kind: .device, value: identity.device)
                }
                .id(identity)
            }
        } header: {
            Text(L("Account"))
        }
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(.footnote)
            .foregroundStyle(.secondary)
    }
}
#endif
