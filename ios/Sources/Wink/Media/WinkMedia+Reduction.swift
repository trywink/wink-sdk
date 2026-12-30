import Foundation
import WinkTransfer

/// How an image or a voice note is made smaller.
@available(iOS 26, macOS 26, *)
extension WinkMedia {
    /// Returns the smallest version of an image or a voice note, or nil when it is the original.
    ///
    /// - Parameters:
    ///   - file: The original.
    ///   - contentType: Its type.
    ///   - scratch: Where to make the folder of the version.
    /// - Returns: The version, which is to be deleted with ``cleanup()``.
    static func prepareImageOrAudio(file: URL, contentType: String, scratch: URL) async -> Self? {
        let task = Task.detached(priority: .utility) {
            await smallestVersion(of: file, contentType: contentType.lowercased(), in: scratch)
        }
        return await withTaskCancellationHandler {
            await task.value
        } onCancel: {
            task.cancel()
        }
    }

    private static func smallestVersion(of file: URL, contentType: String, in folder: URL) async -> Self? {
        guard !Task.isCancelled else { return nil }
        let size = try? byteCount(ofFile: file)
        guard let size, supportsPreparation(file, contentType: contentType, bytes: size) else {
            recordOriginal(.unsupported)
            return nil
        }
        let start = ContinuousClock.now
        guard let directory = try? makeDirectory(in: folder) else {
            recordOriginal(.storage)
            return nil
        }
        var reduction = Reduction(original: file, originalSize: size, directory: directory)
        switch contentType {
        case "image/png": reduction.reduceImage()
        case "audio/mp4": await reduction.reduceVoiceNote()
        default: break
        }
        let isCancelled = Task.isCancelled
        if isCancelled || reduction.smallest == nil { try? FileManager.default.removeItem(at: directory) }
        guard !isCancelled else { return nil }
        if reduction.smallest == nil { recordOriginal(reduction.reason) }
        let note = preparedNote(
            contentType,
            pixels: contentType == "image/png" ? WinkPNG.pixels(of: file) : nil,
            from: size,
            to: reduction.smallestSize,
            milliseconds: Int((ContinuousClock.now - start) / .milliseconds(1))
        )
        log.notice("Prepared \(note, privacy: .public)")
        return reduction.smallest
    }
}

/// The versions of an attachment, of which only the smallest counts.
///
/// Each one is made from the original.
@available(iOS 26, macOS 26, *)
private struct Reduction {
    let original: URL
    let originalSize: Int
    /// Where they are made.
    let directory: URL
    private(set) var smallest: WinkMedia?
    private(set) var smallestSize: Int
    /// Why the original goes, while nothing is smaller.
    private(set) var reason = WinkMedia.OriginalReason.encoderFailed

    init(original: URL, originalSize: Int, directory: URL) {
        self.original = original
        self.originalSize = originalSize
        self.directory = directory
        smallestSize = originalSize
    }

    /// Packs an image as it is.
    ///
    /// One that cannot be packed smaller, as with an odd number of rows, is compressed again as a PNG.
    mutating func reduceImage() {
        pack(.png(original))
        guard smallest == nil, !Task.isCancelled else { return }
        let image = directory.appendingPathComponent("screen.png")
        do {
            try WinkPNG.optimize(original, to: image)
            if FileManager.default.fileExists(atPath: image.path) { try consider(image) } else { reason = .noSavings }
        } catch {
            reason = .encoderFailed
        }
    }

    /// Packs a voice note as it is, and also converts it, which may be smaller.
    mutating func reduceVoiceNote() async {
        pack(.audio(original))
        guard !Task.isCancelled else { return }
        let note = directory.appendingPathComponent("voice.m4a")
        do {
            try await WinkTransfer.transcode(.aac16(original), to: note)
            // Converted, it can last longer than the limit. The packet is always as long as the original.
            _ = try await WinkMedia.durationMs(of: note, kind: .audio)
            try consider(note)
        } catch {
            reason = .encoderFailed
        }
    }

    private mutating func pack(_ media: Media) {
        let packet = directory.appendingPathComponent("payload.wnkt")
        do {
            _ = try WinkTransfer.compress(media, to: packet)
            try consider(packet, marker: WinkMedia.packetMarker)
        } catch {
            reason = .encoderFailed
        }
    }

    private mutating func consider(_ version: URL, marker: String? = nil) throws {
        guard let size = try version.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > 0 else { return }
        guard size < smallestSize else {
            reason = .noSavings
            return
        }
        smallestSize = size
        smallest = WinkMedia(url: version, marker: marker, originalSize: originalSize, directory: directory)
    }
}
