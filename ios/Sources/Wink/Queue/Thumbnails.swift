#if os(iOS)
import AVFoundation
import ImageIO
import UIKit

/// What the queue shows of the files, read once for each.
@MainActor
enum Thumbnails {
    private static let maximumPixelSize = 240
    private static var images: [String: UIImage] = [:]
    private static var durations: [String: TimeInterval] = [:]

    /// Returns a small image of a capture, or nil when there is none in the file.
    static func image(_ file: URL) -> UIImage? {
        if let known = images[file.path] { return known }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: maximumPixelSize,
            kCGImageSourceCreateThumbnailWithTransform: true,
        ]
        guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
            let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        else { return nil }
        let image = UIImage(cgImage: thumbnail)
        images[file.path] = image
        return image
    }

    /// Returns how many seconds a voice note lasts, or nil when it cannot be read.
    static func duration(ofNote file: URL) -> TimeInterval? {
        if let known = durations[file.path] { return known }
        guard let player = try? AVAudioPlayer(contentsOf: file) else { return nil }
        durations[file.path] = player.duration
        return player.duration
    }
}
#endif
