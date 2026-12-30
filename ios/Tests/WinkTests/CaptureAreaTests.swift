import CoreGraphics
import Foundation
import Testing
import WinkProtocol

@testable import Wink

/// What Capture takes.
@Suite struct CaptureAreaTests {
    private let view = CGSize(width: 390, height: 844)
    private func area(_ x: CGFloat, _ y: CGFloat, _ x2: CGFloat, _ y2: CGFloat, scale: CGFloat = 2) -> CaptureArea? {
        CaptureArea(from: CGPoint(x: x, y: y), to: CGPoint(x: x2, y: y2), in: view, scale: scale)
    }

    @Test func aTapTakesTheWholeScreen() {
        #expect(area(100, 100, 100, 100) == .whole)
        #expect(area(100, 100, 107, 107) == .whole, "9.9 points")
        #expect(area(100, 100, 110, 100) != .whole)
    }

    @Test func returningToTheOriginAfterADragNeverTakesEverything() {
        let start = CGPoint(x: 100, y: 100)
        for farthest in [CGPoint(x: 106, y: 108), CGPoint(x: 320, y: 540)] {
            var trace = CaptureArea.Trace.idle
            trace.update(from: start, to: start)
            trace.update(from: start, to: farthest)
            trace.update(from: start, to: CGPoint(x: 101, y: 102))
            #expect(trace.finish(from: start, to: start, in: view, scale: 2) == nil)
        }
    }

    @Test func aTapStaysBelowTheThresholdThroughoutIncludingLift() {
        let start = CGPoint(x: 100, y: 100)
        var trace = CaptureArea.Trace.idle
        trace.update(from: start, to: CGPoint(x: 107, y: 107))
        #expect(trace.finish(from: start, to: start, in: view, scale: 2) == .whole)
        trace.update(from: start, to: start)
        #expect(trace.finish(from: start, to: CGPoint(x: 106, y: 108), in: view, scale: 2) == nil)
    }

    @Test func aCancelledDragLeavesNoSelectionForTheNextGesture() {
        let start = CGPoint(x: 100, y: 100)
        var trace = CaptureArea.Trace.idle
        trace.update(from: start, to: .zero)
        trace = .idle
        #expect(trace.finish(from: start, to: start, in: view, scale: 2) == nil)
        trace.update(from: start, to: start)
        #expect(trace.finish(from: start, to: start, in: view, scale: 2) == .whole)
        trace.update(from: start, to: .zero)
        let area = trace.finish(from: start, to: CGPoint(x: 40, y: 24), in: view, scale: 2)
        #expect(area == .area(.init(x: 40, y: 24, width: 60, height: 76)))
        #expect(trace == .idle)
    }

    @Test func aLineIsMarkedAgain() {
        #expect(area(100, 100, 300, 110) == nil)
        #expect(area(100, 100, 123.9, 300) == nil)
        #expect(area(100, 100, 124, 124) == .area(.init(x: 100, y: 100, width: 24, height: 24)))
        #expect(area(380, 100, 420, 200) == nil, "only 10 points of it are in the view")
    }

    @Test func anAreaIsInWholePointsAndInTheView() {
        #expect(area(10.4, 20.6, 110.2, 220.1) == .area(.init(x: 10, y: 20, width: 101, height: 201)))
        #expect(area(110.2, 220.1, 10.4, 20.6) == .area(.init(x: 10, y: 20, width: 101, height: 201)), "either way")
        #expect(area(300.5, 800.5, 500, 900) == .area(.init(x: 300, y: 800, width: 90, height: 44)))
        #expect(area(-5, -5, 60, 60) == .area(.init(x: 0, y: 0, width: 60, height: 60)))
    }

    /// PNG Exact takes no picture with an odd number of rows.
    @Test func thePictureHasAnEvenNumberOfRows() {
        #expect(area(10, 20, 60, 61, scale: 3) == .area(.init(x: 10, y: 20, width: 50, height: 42)))
        #expect(area(10, 20, 60, 60, scale: 3) == .area(.init(x: 10, y: 20, width: 50, height: 40)))
        #expect(area(10, 803, 60, 844, scale: 3) == .area(.init(x: 10, y: 802, width: 50, height: 42)), "at the bottom, upwards")
        #expect(
            CaptureArea(from: .zero, to: CGPoint(x: 50, y: 401), in: CGSize(width: 874, height: 401), scale: 3)
                == .area(.init(x: 0, y: 0, width: 50, height: 400)),
            "from top to bottom there is no more: one point less"
        )
    }
}
