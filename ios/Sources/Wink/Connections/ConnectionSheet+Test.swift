#if os(iOS)
import SwiftUI

/// The test of the round trip that the user asked for, and how it went.
struct RoundTripTest {
    struct Request: Equatable {
        let identity: WinkConnectionStatus.Identity
        let token = UUID()
    }

    /// The test on its way.
    var request: Request?
    /// What there is to say of it.
    var words = ""
    /// The last test that got its answer.
    var confirmation: (identity: WinkConnectionStatus.Identity, date: Date)?

    var isRunning: Bool { request != nil }

    mutating func start(for identity: WinkConnectionStatus.Identity) {
        confirmation = nil
        words = ""
        request = Request(identity: identity)
    }

    /// Forgets a test that was of another device.
    ///
    /// When the connection comes back, the device is the one that the test was asked for, and the test goes on.
    mutating func keepOnly(for identity: WinkConnectionStatus.Identity?) {
        if let request, identity == nil || identity == request.identity { return }
        self = RoundTripTest()
    }
}

// MARK: - Its section

@available(iOS 26, *)
extension WinkConnectionSheet {
    /// The last signal of the computer, the check of Wink Cloud and the test.
    func testSection(_ snapshot: ConnectionSnapshot) -> some View {
        Section {
            if let seconds = snapshot.signedSecondsAgo {
                LabeledContent(L("Last signed signal")) {
                    Text(verbatim: Self.age(seconds))
                        .font(.subheadline)
                        .monospacedDigit()
                }
            }
            Button(L("Check Wink Cloud")) { check.startForUser() }
                .disabled(check.isRunningForUser)
            if snapshot.isLinked {
                roundTripButton(snapshot)
                if !test.words.isEmpty { Text(test.words).font(.callout) }
            }
        } header: {
            Text(L("Test"))
        } footer: {
            if snapshot.isLinked {
                Text(L("The test sends a control message to Echo on your computer without screenshots or files."))
            }
        }
    }

    private func roundTripButton(_ snapshot: ConnectionSnapshot) -> some View {
        Button {
            guard snapshot.canTestEcho, !test.isRunning, let identity = snapshot.identity else { return }
            test.start(for: identity)
        } label: {
            roundTripLabel(for: snapshot.status.identity)
        }
        .disabled(test.isRunning || !snapshot.canTestEcho)
    }

    @ViewBuilder private func roundTripLabel(for identity: WinkConnectionStatus.Identity?) -> some View {
        let title = Text(test.isRunning ? L("Waiting for a reply…") : L("Test round trip"))
        if let confirmation = test.confirmation, confirmation.identity == identity {
            let detail = confirmed(at: confirmation.date)
            ViewThatFits(in: .horizontal) {
                HStack {
                    title
                    Spacer(minLength: 8)
                    detail
                }
                VStack(alignment: .leading, spacing: 4) {
                    title
                    detail
                }
            }
        } else {
            title
        }
    }

    private func confirmed(at date: Date) -> some View {
        let style = Date.FormatStyle(date: .omitted, time: .standard).locale(Wink.dateLocale())
        return Text(L("Confirmed") + " · " + date.formatted(style))
            .font(.footnote)
            .monospacedDigit()
            .foregroundStyle(Color.secondary)
    }

    /// Returns how long ago something was, in the largest unit that it fills.
    private static func age(_ seconds: Int) -> String {
        let minute = 60
        let hour = 60 * minute
        let day = 24 * hour
        let age =
            switch seconds {
            case ..<minute: DateComponents(second: -seconds)
            case ..<hour: DateComponents(minute: -seconds / minute)
            case ..<day: DateComponents(hour: -seconds / hour)
            default: DateComponents(day: -seconds / day)
            }
        let formatter = RelativeDateTimeFormatter()
        formatter.locale = Wink.locale
        formatter.dateTimeStyle = .named
        return formatter.localizedString(from: age)
    }

    func runTest() async {
        guard let request = test.request, !Task.isCancelled else { return }
        defer { if test.request == request { test.request = nil } }
        let wasAnswered = await RoundTrip.run(request.token, identity: request.identity, cloud: cloud) { test.words = $0 }
        if wasAnswered { test.confirmation = (request.identity, .now) }
    }
}
#endif
