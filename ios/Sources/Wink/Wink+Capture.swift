#if os(iOS)
import UIKit
import WinkProtocol

extension Wink {
    /// A picture of the window of the app, saved in ``folder``.
    struct Capture {
        let file: URL
        /// What was captured of the window, or nil for all of it.
        let view: Instruction.View?
    }

    /// Captures the window of the app, with its sheets and the strokes, and without the tools of Wink.
    ///
    /// - Parameters:
    ///   - area: What to take of it. What is out of it is never drawn.
    ///   - requiresDrawing: Only take the window in which the user drew, with the strokes still visible.
    /// - Returns: The capture, or nil when it cannot be saved or it is no longer wanted.
    static func capture(_ area: CaptureArea, requiresDrawing: Bool = false) async -> Capture? {
        guard let window else { return nil }
        state.isHidingTools = true
        defer { state.isHidingTools = false }
        // Until the tools are gone from the screen.
        try? await Task.sleep(for: .milliseconds(120))
        guard !Task.isCancelled, window === self.window else { return nil }
        if requiresDrawing {
            guard window === Canvas.drawingWindow, window === Canvas.shared.window, !window.isHidden,
                window.windowScene?.activationState == .foregroundActive, !state.isHidden, !isPresentingConnections,
                !state.isStroking, !Canvas.shared.drawing.strokes.isEmpty
            else { return nil }
        }

        let picture = picture(of: window, area)
        let file = RecordingFile.capture(in: folder)
        do {
            guard let data = picture.image.pngData() else { return nil }
            try data.write(to: file)
            return Capture(file: file, view: picture.view)
        } catch {
            return nil
        }
    }

    static func picture(of window: UIWindow, _ area: CaptureArea) -> (image: UIImage, view: Instruction.View?) {
        let scale = UIScreen.main.scale
        var bounds = window.bounds
        var view: Instruction.View?
        switch area {
        case .area(let zone):
            view = Instruction.View(width: bounds.width, height: bounds.height, scale: scale, zone: zone)
            bounds = zone.rect
        case .whole:
            bounds.size.height = CaptureArea.height(ofWhole: bounds.height, scale: scale)
        }
        let image = UIGraphicsImageRenderer(bounds: bounds).image { context in
            if Platform.isMac {
                // The system paints what is behind a sheet, and it is not in the window.
                UIColor.systemBackground.resolvedColor(with: window.traitCollection).setFill()
                context.fill(bounds)
            }
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        return (image, view)
    }
}
#endif
