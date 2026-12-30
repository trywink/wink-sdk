// swift-format-ignore-file: NeverForceUnwrap
#if os(iOS)
import Testing
import UIKit
import Vision

/// What was drawn, for a test that looks at its colours.
struct Picture {
    let width: Int, height: Int
    private let bytes: [UInt8]

    init(_ image: CGImage) {
        let (width, height) = (image.width, image.height)
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        bytes.withUnsafeMutableBytes {
            CGContext(
                data: $0.baseAddress,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: width * 4,
                space: CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            )?
            .draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        }
        (self.width, self.height, self.bytes) = (width, height, bytes)
    }

    /// The window as it is now, halfway through an animation or not, a pixel a point.
    @MainActor init(_ window: UIWindow) {
        let format = UIGraphicsImageRendererFormat()
        (format.scale, format.opaque) = (1, true)
        let image = UIGraphicsImageRenderer(size: window.bounds.size, format: format).image {
            (window.layer.presentation() ?? window.layer).render(in: $0.cgContext)
        }
        self.init(image.cgImage!)
    }

    typealias Color = (r: Int, g: Int, b: Int)

    /// The colour there, or at the nearest edge.
    func color(_ x: CGFloat, _ y: CGFloat) -> Color {
        let i = (min(max(Int(y), 0), height - 1) * width + min(max(Int(x), 0), width - 1)) * 4
        return (Int(bytes[i]), Int(bytes[i + 1]), Int(bytes[i + 2]))
    }

    func points(where matches: (Color) -> Bool) -> [CGPoint] {
        (0..<height).flatMap { y in (0..<width).map { x in CGPoint(x: x, y: y) } }.filter { matches(color($0.x, $0.y)) }
    }
}

extension UIWindow {
    /// The lines of text that can be read in it.
    func readLines() throws -> [String] {
        let image = UIGraphicsImageRenderer(bounds: bounds).image { layer.render(in: $0.cgContext) }
        let request = VNRecognizeTextRequest()
        request.recognitionLanguages = ["en-US"]
        try VNImageRequestHandler(cgImage: #require(image.cgImage)).perform([request])
        return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    }
}
#endif
