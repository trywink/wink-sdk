import Foundation

/// Why an instruction has not reached the computer.
///
/// It comes from the record, so it is the same after the app opens again.
enum DeliveryNotice: Equatable {
    /// A limit holds it back until then.
    case limit(SendCap, retryAt: Date)
    /// It goes when another one ends.
    case waiting
    /// Nobody took it in time.
    case expired
    /// It failed several times by itself. It is still tried, and can be cancelled.
    case retrying
}

#if os(iOS)
@MainActor
extension DeliveryNotice {
    var text: String {
        switch self {
        case .waiting: L("On hold · goes when another one ends")
        case .expired: L("Expired. Delivery unconfirmed.")
        case .retrying: L("Not sent yet after several attempts · still trying")
        case .limit(let cap, let date): cap.text(until: statusDate(date))
        }
    }

    /// Whether another plan would let it go now.
    var offersUpgrade: Bool {
        guard case .limit(let cap, _) = self else { return false }
        return [.month, .recordings, .weeklyMedia, .weeklyText].contains(cap)
    }
}

@MainActor
extension SendCap {
    fileprivate func text(until date: String) -> String {
        switch self {
        case .day: L("Daily send limit · retries \(date)")
        case .weeklyMedia: L("Weekly media limit · renews \(date)")
        case .weeklyText: L("Weekly text limit · renews \(date)")
        case .serviceMedia: L("Wink has paused new attachments for everyone. They return on \(date). You can still send text.")
        case .serviceTasks: L("Wink has paused new tasks for everyone. They return on \(date). You can continue open ones.")
        case .month: L("Monthly send limit · renews \(date)")
        case .recordings: L("Recording limit · renews \(date)")
        case .files: L("Daily file transfer limit · retries \(date)")
        case .unspecified, .space: L("Send limit · retries \(date)")
        }
    }
}
#endif
