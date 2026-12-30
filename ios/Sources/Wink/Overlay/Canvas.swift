#if os(iOS)
import PencilKit
import SwiftUI

/// The strokes over the app.
///
/// There is one canvas for all of it.
@MainActor
enum Canvas {
    private static let lineWidth: CGFloat = 3

    static let shared: PKCanvasView = {
        let canvas = PKCanvasView()
        canvas.backgroundColor = .clear
        canvas.isOpaque = false
        canvas.drawingPolicy = .anyInput
        canvas.tool = PKInkingTool(.monoline, color: Theme.uiAccent, width: lineWidth)
        // PencilKit changes the colours of the ink in dark: the strokes are always the pink of the brand.
        canvas.overrideUserInterfaceStyle = .light
        canvas.delegate = watcher
        return canvas
    }()

    private static let watcher = Watcher()

    static func erase() {
        shared.drawing = PKDrawing()
        Wink.state.hasStrokes = false
    }

    /// Tells the overlay whether there are strokes, and whether one is being drawn.
    private final class Watcher: NSObject, PKCanvasViewDelegate {
        func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
            MainActor.assumeIsolated {
                let hasStrokes = !canvasView.drawing.strokes.isEmpty
                if Wink.state.hasStrokes != hasStrokes { Wink.state.hasStrokes = hasStrokes }
            }
        }

        func canvasViewDidBeginUsingTool(_ canvasView: PKCanvasView) {
            MainActor.assumeIsolated { Wink.state.isStroking = true }
        }

        func canvasViewDidEndUsingTool(_ canvasView: PKCanvasView) {
            MainActor.assumeIsolated { Wink.state.isStroking = false }
        }
    }
}

struct CanvasView: UIViewRepresentable {
    let isDrawing: Bool

    func makeUIView(context: Context) -> PKCanvasView {
        Canvas.shared
    }

    func updateUIView(_ canvas: PKCanvasView, context: Context) {
        canvas.isUserInteractionEnabled = isDrawing
    }
}
#endif
