
#if DEBUG && WINK_ENGINE_LAB && os(macOS)
@available(macOS 26, *)
extension PairingExchange {
    init(labCode: PairingCode, loopback: String) throws {
        guard loopback.hasPrefix("http://127.0.0.1:"), RelayOrigin.canonical(loopback) == loopback else {
            throw Failure.unavailable
        }
        code = labCode
        origin = loopback
    }
}
#endif
