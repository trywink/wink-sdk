import Foundation
import OSLog

/// What this device notes of each attachment, to know why one travels as it does.
///
/// Only what was decided, sizes, times and error codes: never a name, a channel, a description or anything of the content.
@available(iOS 26, macOS 26, *)
extension WinkMedia {
    static let log = Logger(subsystem: "dev.trywink.sdk", category: "transfer")

    /// The domains of errors that are named.
    ///
    /// Any other could say something of the app.
    private static let namedDomains = [
        NSCocoaErrorDomain, NSPOSIXErrorDomain, NSOSStatusErrorDomain, "AVFoundationErrorDomain", "CoreMediaErrorDomain",
        "CoreVideoErrorDomain",
    ]

    static func recordOriginal(_ reason: OriginalReason) {
        log.notice("Original selected: \(reason.rawValue, privacy: .public)")
    }

    /// Says what preparing an attachment gave: `image/png 1206×2622: 812345 → 431200 bytes in 96 ms`.
    static func preparedNote(
        _ type: String,
        pixels: (width: Int, height: Int)?,
        from original: Int,
        to sent: Int,
        milliseconds: Int
    ) -> String {
        let size = pixels.map { " \($0.width)×\($0.height)" } ?? ""
        return "\(type)\(size): \(original) → \(sent) bytes in \(milliseconds) ms"
    }

    /// Notes why a video could not be read, checked or written: its error, and the two under it.
    static func recordVideoIO(_ stage: VideoTransfer.Stage, error: Error, codec: VideoTransfer.Codec = .original) {
        var cause: NSError? = error as NSError
        for depth in 0...2 {
            guard let current = cause else { return }
            let domain = namedDomains.contains(current.domain) ? current.domain : "other"
            log.notice(
                """
                Video \(codec.rawValue, privacy: .public) \(stage.rawValue, privacy: .public) cause \(depth, privacy: .public) \
                \(domain, privacy: .public) code \(current.code, privacy: .public)
                """
            )
            cause = current.userInfo[NSUnderlyingErrorKey] as? NSError
        }
    }
}
