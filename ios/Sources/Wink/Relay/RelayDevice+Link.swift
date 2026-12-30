import Foundation

/// Whether Wink Cloud is reached, as the overlay shows it.
@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Notes whether Wink Cloud is reached, and says it when something of it changed.
    ///
    /// `isTrying` says that it was cut, and that the attempt that tells whether it is lost has not ended.
    func announce(isReached: Bool, isTrying: Bool = false) async {
        if isOnline != isReached {
            isOnline = isReached
            // What waited only for the network goes at once. A limit of the plan still holds: the courier has its time.
            if isReached { backoff.end() }
        }
        let hasChanged = lastLink?.reached != isReached || lastLink?.trying != isTrying || lastLink?.outdated != isOutdated
        guard let sink, hasChanged else { return }
        let since = lastLink?.reached == isReached ? lastLink?.since : nil
        let link = Link(reached: isReached, since: since ?? Date(), trying: isTrying, outdated: isOutdated)
        lastLink = link
        _ = await sink(.link(link))
    }

    /// Notes that Wink Cloud is not reached, or that it is still being tried.
    ///
    /// The first cut waits for the first attempt. An attempt whose socket failed waits for its request.
    ///
    /// - Parameter wasCut: Whether it was reached until now.
    func announceLoss(wasCut: Bool) async {
        let willAsk = token != nil && nextPoll <= Date()
        let isTrying = wasCut ? attempts == 0 : willAsk && lastLink?.trying != false
        await announce(isReached: false, isTrying: isTrying)
    }
}
