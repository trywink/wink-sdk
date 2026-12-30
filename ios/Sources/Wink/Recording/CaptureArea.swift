import CoreGraphics
import WinkProtocol

/// What a capture takes of the screen, by the finger that marks it.
enum CaptureArea: Equatable {
    case whole
    /// An area, in points of the view.
    case area(Instruction.Recording.Zone)

    /// How far a finger goes, in points, when it is not a tap.
    private static let minimumDrag: CGFloat = 10
    /// The shortest side of an area, in points.
    private static let minimumSide: CGFloat = 24

    /// Once the finger has dragged, returning to its origin cannot turn that gesture into a whole-screen tap.
    enum Trace {
        case idle, tapping, dragging

        mutating func update(from start: CGPoint, to point: CGPoint) {
            guard self != .dragging else { return }
            self = hypot(point.x - start.x, point.y - start.y) < minimumDrag ? .tapping : .dragging
        }

        mutating func finish(from start: CGPoint, to end: CGPoint, in view: CGSize, scale: CGFloat) -> CaptureArea? {
            defer { self = .idle }
            guard self != .idle else { return nil }
            let area = CaptureArea(from: start, to: end, in: view, scale: scale)
            if self == .dragging, area == .whole { return nil }
            return area
        }
    }

    /// Reads what a finger marked, or returns nil for a line, which is neither a tap nor an area.
    ///
    /// - Parameters:
    ///   - start: Where the finger went down, in points of the view.
    ///   - end: Where it is now.
    ///   - view: The size of the view.
    ///   - scale: How many pixels a point has.
    init?(from start: CGPoint, to end: CGPoint, in view: CGSize, scale: CGFloat) {
        guard hypot(end.x - start.x, end.y - start.y) >= Self.minimumDrag else {
            self = .whole
            return
        }
        let drawn = CGRect(x: min(start.x, end.x), y: min(start.y, end.y), width: abs(end.x - start.x), height: abs(end.y - start.y))
        let marked = drawn.intersection(CGRect(origin: .zero, size: view))
        guard marked.width >= Self.minimumSide, marked.height >= Self.minimumSide else { return nil }

        // In whole points, outwards, and never out of the view.
        let left = marked.minX.rounded(.down)
        let right = min(marked.maxX.rounded(.up), view.width.rounded(.down))
        let lowest = view.height.rounded(.down)
        var top = marked.minY.rounded(.down)
        var bottom = min(marked.maxY.rounded(.up), lowest)
        if Self.hasOddRows(bottom - top, scale: scale) {
            // One point more where it fits. An area as tall as the view has one less.
            if bottom < lowest { bottom += 1 } else if top > 0 { top -= 1 } else { bottom -= 1 }
        }
        self = .area(Instruction.Recording.Zone(x: left, y: top, width: right - left, height: bottom - top))
    }

    /// Returns how much is taken of a whole view.
    ///
    /// Some iPhones on their side have an odd number of rows, and lose the last point.
    static func height(ofWhole height: CGFloat, scale: CGFloat) -> CGFloat {
        let losesAPoint = hasOddRows(height, scale: scale) && !hasOddRows(height - 1, scale: scale)
        return losesAPoint ? height - 1 : height
    }

    /// Whether the picture would have an odd number of rows, which cannot be packed: it would travel three times as big.
    private static func hasOddRows(_ height: CGFloat, scale: CGFloat) -> Bool {
        !(height * scale).truncatingRemainder(dividingBy: 2).isZero
    }
}

extension Instruction.Recording.Zone {
    init(_ rect: CGRect) {
        self.init(x: rect.minX, y: rect.minY, width: rect.width, height: rect.height)
    }

    var rect: CGRect { CGRect(x: x, y: y, width: width, height: height) }
}
