#if os(iOS)
import SwiftUI

@MainActor
extension ChannelLight {
    var color: Color {
        switch self {
        case .red: Theme.danger
        case .checking: Theme.text2
        case .orange: .orange
        case .waitingForStatus, .yellow, .echo: .yellow
        case .green: Theme.success
        }
    }

    var words: String {
        switch self {
        case .red: Wink.courier.link?.outdated == true ? L("Update needed") : L("Wink Cloud unreachable")
        case .orange: L("Computer offline")
        case .echo: L("Echo only")
        case .yellow: L("No agent")
        case .checking: L("Checking…")
        case .waitingForStatus: "…"
        case .green: L("Online")
        }
    }

    /// Where a task waits that the computer has and no agent has taken.
    var held: String {
        switch self {
        case .green: L("queued for \(Wink.agentName)")
        case .echo: L("Echo only")
        case .yellow: L("no agent · on your computer")
        case .red, .orange, .waitingForStatus, .checking: L("on your computer")
        }
    }
}

@MainActor
extension ChannelLight.State {
    var label: String {
        switch self {
        case .online: L("Online")
        case .offline: L("Offline")
        case .unknown: L("Unknown")
        case .checking: L("Checking")
        case .unavailable: L("Inactive")
        case .echo: L("Echo only")
        case .ready: L("Ready")
        }
    }
}

/// Returns a date as the notices say it: the day and the hour.
@MainActor
func statusDate(_ date: Date) -> String {
    date.formatted(Date.FormatStyle().month(.abbreviated).day().hour().minute().locale(Wink.dateLocale()))
}
#endif
