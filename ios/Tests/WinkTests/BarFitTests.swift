#if os(iOS)
import SwiftUI
import Testing
import UIKit
@testable import Wink

/// The open bar is whole on the screen, drawn for real, in any window: standing, closer together in a low one, lying down in a lower one;
/// wherever the mark was left, on either side, in an app that reads in either direction.
///
/// Run on a simulator.
@Suite(.serialized, .sharesWink) @MainActor struct BarFitTests {
    @Test(arguments: [
        (320.0, 568.0, false, false), (387, 844, false, false), (388, 844, false, true), (390, 844, false, true),
        (395, 844, false, true), (396, 844, true, true), (440, 956, true, true), (1194, 834, true, true), (844, 320, false, false),
    ])
    func conversationNeedsRoomBesideTheBar(width: CGFloat, height: CGFloat, fits: Bool, cardFits: Bool) {
        let model = OverlayModel(state: OverlayState())
        model.stage = CGSize(width: width, height: height)
        for x in [CGFloat.zero, width] {
            model.position = model.snapped(CGPoint(x: x, y: height / 2))
            model.panel = .queue
            #expect(!model.opensBesideBar && !model.isOpen)
            model.panel = .conversation("task")
            let beside = Platform.isWide && fits
            #expect(model.opensBesideBar == beside)
            #expect(model.isOpen == beside)
            if beside {
                let place = model.panelPlace(for: .queue)
                let edge = model.shownMark.x
                let distance = model.isOnRight ? edge - (place.x + place.width) : place.x - edge
                #expect(place.width >= 288)
                #expect(distance >= BarMetrics.width / 2 + OverlayModel.PanelMetrics.gap)
            }
            model.panel = .queue
            #expect(!model.opensBesideBar && !model.isOpen)
            model.panel = .card
            #expect(model.opensBesideBar == (Platform.isWide && cardFits))
            model.closePanel()
        }
    }

    @Test func inboxReplacesTheBarEvenAfterResizingOrReturningFromAConversation() {
        let model = OverlayModel(state: OverlayState())
        model.stage = CGSize(width: 320, height: 568)
        model.isOpen = true
        model.panel = .queue
        for size in [CGSize(width: 320, height: 568), CGSize(width: 568, height: 320), CGSize(width: 1194, height: 834)] {
            model.stage = size
            #expect(model.panel == .queue)
            #expect(!model.opensBesideBar && !model.isOpen)
            #expect(model.closesOnTapOutside)
        }
        model.panel = .conversation("task")
        #expect(model.opensBesideBar == Platform.isWide)
        model.panel = .queue
        #expect(!model.opensBesideBar && !model.isOpen)
        model.closePanel()
        #expect(model.panel == nil && !model.isOpen)
        model.toggleOpen()
        #expect(model.isOpen)
        model.panel = .card
        #expect(model.opensBesideBar == Platform.isWide)
        model.closePanel()
    }

    @Test(arguments: [
        (390.0, 844.0, 72.0, 240.0), (568, 320, 72, 232), (692, 248, 72, 232),
        (692, 247, 240, 72), (320, 200, 240, 72), (240, 180, 208, 72),
    ])
    func foldedDrawingToolsFitAtEitherEnd(width: CGFloat, height: CGFloat, barWidth: CGFloat, barHeight: CGFloat) {
        let model = OverlayModel(state: OverlayState())
        model.stage = CGSize(width: width, height: height)
        model.isOpen = true
        model.toggleDrawing()
        #expect(model.showsDrawingBar)
        for corner in [CGPoint.zero, CGPoint(x: width, y: height)] {
            model.position = model.snapped(corner)
            #expect(model.shownBarHeight == barHeight)
            #expect(model.isBarFlat == (barHeight == 72))
            if model.isBarFlat {
                #expect(abs(model.flatBarWidth - barWidth) < 0.01)
                #expect(abs(model.flatButtonWidth * 3 + 2 * 4 + 2 * 4 + 8 + 56 + 2 * 8 - barWidth) < 0.01)
            }
        }
        model.stopDrawing()
    }

    @Test(arguments: [
        (390.0, 844.0, "standing"), (375, 667, "standing"), (852, 393, "compact"), (667, 375, "compact"),
        (700, 360, "lying"), (568, 320, "lying"), (693, 320, "lying"), (375, 300, "lying"),
    ])
    func theOpenBarIsWholeOnTheScreen(width: Double, height: Double, shape: String) async {
        for direction in [UITraitEnvironmentLayoutDirection.leftToRight, .rightToLeft] {
            for (x, y) in [(width - 60, height - 50), (60, height / 2), (width - 60, 50)] {
                let state = OverlayState()
                let model = OverlayModel(state: state)
                let window = UIWindow(frame: CGRect(x: 0, y: 0, width: width, height: height))
                model.stage = window.bounds.size
                model.drag(by: CGSize(width: x - model.shownMark.x, height: y - model.shownMark.y))
                model.endDrag()
                let mark = model.shownMark
                HitAreas.bar = .zero
                // Just after a drag a tap is the drag's own.
                for _ in 0..<40 where !model.isOpen {
                    try? await Task.sleep(for: .milliseconds(25))
                    model.toggleOpen()
                }
                window.traitOverrides.layoutDirection = direction
                window.rootViewController = Wink.hosting(
                    ZStack(alignment: .topLeading) {
                        Color.white
                        BarLayer(model: model, state: state)
                    }.coordinateSpace(name: "wink").ignoresSafeArea()
                )
                window.makeKeyAndVisible()
                window.layoutIfNeeded()
                for _ in 0..<50 where HitAreas.bar.width < 72 { try? await Task.sleep(for: .milliseconds(20)) }
                let bar = HitAreas.bar
                let name = "\(Int(width))×\(Int(height)) \(direction.rawValue), mark at \(Int(x)),\(Int(y)): \(bar)"
                #expect(window.bounds.contains(bar) && !bar.isEmpty, "\(name)")
                switch shape {
                case "standing": #expect(bar.size == CGSize(width: 72, height: 420), "\(name)")
                case "compact": #expect(bar.size == CGSize(width: 72, height: 352), "\(name)")
                default:
                    #expect(
                        bar.height == 72 && bar.width == model.flatBarWidth && model.flatButtonWidth >= 32 && !model.opensBesideBar,
                        "\(name)"
                    )
                }
                // «Close» is where the mark is, but for what the bar moved to fit.
                #expect(model.shownMark.x == mark.x && (shape != "lying" || model.shownMark.y == mark.y), "\(name)")
                #expect(
                    abs(bar.minX - (model.isOnRight ? mark.x + 36 - bar.width : mark.x - 36)) < 1,
                    "«Close» at the mark's side: \(name)"
                )
                window.isHidden = true
                window.rootViewController = nil
                model.toggleOpen()
                #expect(model.shownMark == mark, "closed, Wink is where it was: \(name)")
                try? await Task.sleep(for: .milliseconds(20))
            }
        }
    }

    /// With the keyboard up the bar is whole in what it leaves, and as it was when it goes.
    @Test(arguments: [(390.0, 844.0, 508.0, 420.0), (375, 667, 407, 352), (375, 667, 368, 352), (375, 667, 367, 72), (667, 375, 213, 72)])
    func theOpenBarIsWholeOverTheKeyboard(width: Double, height: Double, keyboard: Double, tall: Double) async {
        for (x, y) in [(width - 60, height - 50), (60, height / 2), (width - 60, 50)] {
            let state = OverlayState()
            let model = OverlayModel(state: state)
            let window = UIWindow(frame: CGRect(x: 0, y: 0, width: width, height: height))
            model.stage = window.bounds.size
            model.drag(by: CGSize(width: x - model.shownMark.x, height: y - model.shownMark.y))
            model.endDrag()
            let mark = model.shownMark
            model.keyboardTop = keyboard
            for _ in 0..<40 where !model.isOpen {
                try? await Task.sleep(for: .milliseconds(25))
                model.toggleOpen()
            }
            HitAreas.bar = .zero
            window.rootViewController = Wink.hosting(
                ZStack(alignment: .topLeading) {
                    Color.white
                    BarLayer(model: model, state: state)
                }.coordinateSpace(name: "wink").ignoresSafeArea()
            )
            window.makeKeyAndVisible()
            window.layoutIfNeeded()
            for _ in 0..<50 where HitAreas.bar.width < 72 { try? await Task.sleep(for: .milliseconds(20)) }
            let name = "\(Int(width))×\(Int(height)), keyboard at \(Int(keyboard)), mark at \(Int(x)),\(Int(y))"
            #expect(!model.isBarUnderKeyboard && HitAreas.bar.height == tall, "\(name): \(HitAreas.bar)")
            #expect(CGRect(x: 0, y: 0, width: width, height: keyboard).contains(HitAreas.bar), "\(name): \(HitAreas.bar)")
            // A panel beside the bar changes nothing of it: it waits under the keyboard where it is not whole.
            model.panel = .card
            model.isOpen = true
            #expect(model.openBarHeight == (height < 420 + 16 ? 352 : 420), "\(name), with a panel: \(model.openBarHeight)")
            #expect(model.isBarUnderKeyboard == (keyboard - 16 < model.openBarHeight), "\(name), with a panel")
            model.panel = nil
            model.isOpen = true
            model.keyboardTop = nil
            // The simulator can deliver the final animation frame late under load.
            let expectedHeight: CGFloat = height < 420 + 16 ? 352 : 420
            try? await Task.sleep(for: .milliseconds(400))
            for _ in 0..<80 {
                if window.bounds.contains(HitAreas.bar) && HitAreas.bar.height == expectedHeight { break }
                try? await Task.sleep(for: .milliseconds(20))
            }
            #expect(
                window.bounds.contains(HitAreas.bar) && HitAreas.bar.height == expectedHeight,
                "\(name), gone: \(HitAreas.bar)"
            )
            window.isHidden = true
            window.rootViewController = nil
            model.toggleOpen()
            #expect(model.shownMark == mark, "\(name), closed")
            try? await Task.sleep(for: .milliseconds(20))
        }
    }

    /// Beside the bar, whatever panel is open ends above the keyboard, an app's own one too, and has the room back when
    /// it goes.
    @Test(arguments: [(1194, 834, 420), (1024, 768, 370), (820, 1180, 850)] as [(CGFloat, CGFloat, CGFloat)])
    func everyPanelBesideTheBarEndsAboveTheKeyboard(width: CGFloat, height: CGFloat, keyboard: CGFloat) {
        for y in [height - 60, height / 2, 60] {
            let state = OverlayState()
            let model = OverlayModel(state: state)
            model.stage = CGSize(width: width, height: height)
            model.drag(by: CGSize(width: width - 60 - model.shownMark.x, height: y - model.shownMark.y))
            model.endDrag()
            model.panel = .queue
            model.keyboardTop = keyboard
            #expect(model.panelInsets.bottom == height - keyboard + OverlayModel.PanelMetrics.gap)
            model.keyboardTop = nil
            #expect(model.panelInsets.bottom == model.insets.bottom + OverlayModel.PanelMetrics.bottomMargin)
            for (panel, anchor) in [(OverlayModel.Panel.card, OverlayModel.Anchor.chat), (.conversation("task"), .queue)] {
                model.keyboardTop = nil
                model.panel = panel
                let whole = model.panelPlace(for: anchor)
                #expect(whole.bottom == height - model.insets.bottom - 12, "\(panel), no keyboard: \(whole)")
                model.keyboardTop = keyboard
                let over = model.panelPlace(for: anchor)
                #expect(
                    over.bottom == keyboard - 8 && over.top == whole.top && over.bottom - over.top > 300,
                    "\(panel), mark at \(y): \(over)"
                )
                model.keyboardTop = height // a hardware keyboard: nothing on the screen
                #expect(model.panelPlace(for: anchor).bottom == whole.bottom, "\(panel)")
            }
        }
    }

    /// Recording starts and the mark turns into the small bar, each with its own time: the one that goes must leave the
    /// touches to the one that stays, or a tap on it would be the app's and nothing would stop.
    @Test func theTimeBesideTheMarkKeepsItsTouches() async throws {
        let state = OverlayState()
        let model = OverlayModel(state: state)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        model.stage = window.bounds.size
        HitAreas.pills = [:]
        window.rootViewController = UIHostingController(
            rootView: ZStack(alignment: .topLeading) {
                Color.white
                BarLayer(model: model, state: state)
            }.coordinateSpace(name: "wink").ignoresSafeArea()
        )
        window.makeKeyAndVisible()
        defer {
            window.isHidden = true
            window.rootViewController = nil
        }
        try await Task.sleep(for: .milliseconds(200))
        model.screenRecording.open(access: .denied)
        let prepared = model.screenRecording.prepare(area: nil, access: .denied, isAvailable: true)
        let started = model.screenRecording.didStart(.started(isMicrophoneOn: false), access: .denied)
        #expect(prepared && started == .record)
        try await Task.sleep(for: .milliseconds(900)) // the mark has gone: 180 ms, and as much again on a slow computer
        #expect(model.isBarMini && HitAreas.pills.count == 1)
        let pill = try #require(HitAreas.pills.values.first)
        #expect(pill.width > 30 && window.bounds.contains(pill) && HitAreas.contains(CGPoint(x: pill.midX, y: pill.midY)))
    }

    /// A window with the bar lying down in it, the mark at a side.
    private func lying(width: Double, height: Double, left: Bool, top: Bool = false) async -> (window: UIWindow, model: OverlayModel) {
        let state = OverlayState()
        let model = OverlayModel(state: state)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: width, height: height))
        model.stage = window.bounds.size
        model.drag(by: CGSize(width: (left ? 60 : width - 60) - model.shownMark.x, height: (top ? 50 : height - 50) - model.shownMark.y))
        model.endDrag()
        for _ in 0..<40 where !model.isOpen {
            try? await Task.sleep(for: .milliseconds(25))
            model.toggleOpen()
        }
        HitAreas.bar = .zero
        window.rootViewController = UIHostingController(
            rootView: ZStack(alignment: .topLeading) {
                Color.white
                BarLayer(model: model, state: state)
            }.coordinateSpace(name: "wink").ignoresSafeArea()
        )
        window.overrideUserInterfaceStyle = .light
        window.makeKeyAndVisible()
        window.layoutIfNeeded()
        for _ in 0..<50 where HitAreas.bar.width < 72 { try? await Task.sleep(for: .milliseconds(20)) }
        try? await Task.sleep(for: .milliseconds(500))
        return (window, model)
    }

    /// Whether anything is drawn out of the bar's place, but for its shadow.
    private func draws(_ picture: Picture, outOf bar: CGRect) -> Bool {
        let place = bar.insetBy(dx: -8, dy: -8)
        return stride(from: 0, to: picture.height, by: 2).contains { y in
            stride(from: 0, to: picture.width, by: 2).contains { x in
                !place.contains(CGPoint(x: x, y: y)) && picture.color(CGFloat(x), CGFloat(y)).g < 160
            }
        }
    }

    /// Lying down it has no labels, «Close» is where the mark was, and closing it goes as it was: it does not stand up.
    @Test(arguments: [(700.0, 340.0), (568, 320), (375, 300)]) func aBarLyingDownGoesAsItIs(width: Double, height: Double) async {
        for left in [false, true] {
            let (window, model) = await lying(width: width, height: height, left: left)
            let bar = HitAreas.bar
            let mark = model.shownMark
            let name = "\(Int(width))×\(Int(height)), \(left ? "left" : "right")"
            #expect(model.isBarFlat && bar.width > bar.height && bar.minY > 100, "\(name): \(bar)")
            let open = Picture(window)
            let cross = open.color(mark.x, mark.y)
            #expect(!draws(open, outOf: bar), "\(name): no label by the bar")
            #expect(max(cross.r, cross.g, cross.b) < 90, "\(name): «Close» at the mark's place, \(cross)")
            for _ in 0..<40 where model.isOpen {
                model.toggleOpen()
                try? await Task.sleep(for: .milliseconds(5))
            }
            var stood = 0
            var seen = 0
            for _ in 0..<14 {
                seen += 1
                if draws(Picture(window), outOf: bar) { stood += 1 }
                try? await Task.sleep(for: .milliseconds(12))
            }
            #expect(stood == 0, "\(name): it stands up in \(stood) of \(seen) pictures as it goes")
            window.isHidden = true
            window.rootViewController = nil
        }
    }

    /// Dragged from one side to the other, a bar lying down is whole at every step, and on the finger's side.
    @Test(arguments: [(852.0, 340.0), (568, 320), (375, 300)]) func aBarLyingDownIsWholeWhileItIsDragged(
        width: Double,
        height: Double
    ) async {
        for left in [false, true] {
            let (window, model) = await lying(width: width, height: height, left: left)
            let across = (width - 2 * 48) * (left ? 1 : -1)
            for step in 0...10 {
                model.drag(by: CGSize(width: across * Double(step) / 10, height: 0))
                try? await Task.sleep(for: .milliseconds(60))
                #expect(
                    window.bounds.contains(HitAreas.bar) && model.isDragging && model.isOpen,
                    "\(Int(width))×\(Int(height)), \(left ? "from the left" : "from the right"), step \(step): \(HitAreas.bar)"
                )
            }
            #expect(model.isOnRight == left, "at the other side")
            model.endDrag()
            try? await Task.sleep(for: .milliseconds(400))
            #expect(window.bounds.contains(HitAreas.bar), "let go: \(HitAreas.bar)")
            window.isHidden = true
            window.rootViewController = nil
        }
    }

    /// The recording's time goes over a bar lying down, or under it at the top of the window.
    @Test(arguments: [false, true]) func theTimeOfABarLyingDownIsOnTheScreen(top: Bool) async throws {
        HitAreas.pills = [:]
        let (window, model) = await lying(width: 568, height: 320, left: false, top: top)
        defer {
            window.isHidden = true
            window.rootViewController = nil
        }
        model.screenRecording.open(access: .denied)
        let prepared = model.screenRecording.prepare(area: nil, access: .denied, isAvailable: true)
        let started = model.screenRecording.didStart(.started(isMicrophoneOn: false), access: .denied)
        #expect(prepared && started == .record)
        if !model.isOpen { model.toggleOpen() }
        try await Task.sleep(for: .milliseconds(900))
        let pill = try #require(HitAreas.pills.values.first)
        let bar = HitAreas.bar
        #expect(model.isBarFlat && HitAreas.pills.count == 1 && window.bounds.contains(pill), "\(pill)")
        #expect(top ? pill.minY >= bar.maxY : pill.maxY <= bar.minY, "\(pill), bar \(bar)")
    }
}
#endif
