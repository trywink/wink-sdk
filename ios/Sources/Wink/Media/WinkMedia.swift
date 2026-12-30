import Foundation
import WinkProtocol

/// A smaller version of an attachment, which goes in place of the original.
///
/// The queue keeps the original until the computer has the task.
@available(iOS 26, macOS 26, *)
struct WinkMedia: Sendable {
    /// How an attachment says that it is a packet of Wink Transfer.
    static let packetMarker = "wnkt1"

    let url: URL
    /// ``packetMarker`` on a packet, which the computer turns back into the original.
    let marker: String?
    /// How many bytes the original has.
    let originalSize: Int
    /// The folder that was made for it.
    let directory: URL

    /// Deletes it, once it is up or when it is not used.
    func cleanup() {
        try? FileManager.default.removeItem(at: directory)
    }
}

// MARK: - What goes

@available(iOS 26, macOS 26, *)
extension WinkMedia {
    typealias VideoTransfer = Instruction.Attachment.File.VideoTransfer
    typealias OriginalReason = VideoTransfer.OriginalReason

    /// What goes of an attachment: a smaller version of it, or the original.
    struct Version: Sendable {
        /// The smaller version, or nil when the original goes.
        var media: WinkMedia?
        /// How long the smaller version lasts, if it was measured as it was made.
        var durationMs: Int?
        /// How it was converted, if it is a video.
        var videoTransfer: VideoTransfer?

        /// The original in place of this version, for a reason that was found later.
        func givingUp(_ reason: OriginalReason) -> Self {
            guard let videoTransfer else { return Self() }
            return .originalVideo(reason, hevcFailure: videoTransfer.hevcFailure, h264Failure: videoTransfer.h264Failure)
        }

        /// A video that goes as it was recorded.
        static func originalVideo(
            _ reason: OriginalReason,
            hevcFailure: VideoTransfer.Stage? = nil,
            h264Failure: VideoTransfer.Stage? = nil
        ) -> Self {
            let transfer = VideoTransfer(codec: .original, originalReason: reason, hevcFailure: hevcFailure, h264Failure: h264Failure)
            return Self(videoTransfer: transfer)
        }
    }

    /// The largest files that are made smaller, in bytes.
    private static let maximumVideoSize = 200_000_000
    private static let maximumFileSize = 64 * 1024 * 1024
    /// The smallest, in bytes: a packet has 36 of its own.
    private static let minimumSize = 37

    /// Whether a file is of a type and size that can be made smaller.
    static func supportsPreparation(_ file: URL, contentType: String, bytes: Int) -> Bool {
        switch (contentType.lowercased(), file.pathExtension.lowercased()) {
        case ("image/png", "png"), ("audio/mp4", "m4a"): (minimumSize...maximumFileSize).contains(bytes)
        case ("video/mp4", "mp4"): (minimumSize...maximumVideoSize).contains(bytes)
        default: false
        }
    }

    /// Makes a folder for what is made of an attachment, which only this app can read.
    static func makeDirectory(in folder: URL) throws -> URL {
        let directory = folder.appendingPathComponent("media-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(
            at: directory,
            withIntermediateDirectories: false,
            attributes: [.posixPermissions: 0o700]
        )
        return directory
    }

    /// Returns how many bytes a file has, or nil when it is not a file.
    static func byteCount(ofFile file: URL) throws -> Int? {
        let attributes = try FileManager.default.attributesOfItem(atPath: file.path)
        guard attributes[.type] as? FileAttributeType == .typeRegular else { return nil }
        return attributes[.size] as? Int
    }
}
