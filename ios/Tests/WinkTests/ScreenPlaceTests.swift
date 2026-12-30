#if os(iOS)
import SwiftUI
import Testing
import UIKit
@testable import Wink

/// What is placed by the finger's coordinates is drawn there, in an app that reads in either direction, and Wink reads as its own languages
/// do in both.
///
/// Run on a simulator.
@Suite(.serialized, .sharesWink) @MainActor struct ScreenPlaceTests {
    private let zone = CGRect(x: 30, y: 200, width: 120, height: 90)

    /// Where the accent is drawn, a pixel a point, in a window of 390 × 844.
    private func accent(_ view: some View, _ direction: UITraitEnvironmentLayoutDirection) async -> CGRect {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.traitOverrides.layoutDirection = direction
        window.rootViewController = Wink.hosting(
            ZStack(alignment: .topLeading) {
                Color.white
                view
            }.ignoresSafeArea()
        )
        window.overrideUserInterfaceStyle = .light
        window.makeKeyAndVisible()
        window.layoutIfNeeded()
        try? await Task.sleep(for: .milliseconds(300))
        defer {
            window.isHidden = true
            window.rootViewController = nil
        }
        return Picture(window).points { $0.r - $0.g > 50 }.reduce(.null) { $0.union(CGRect(origin: $1, size: CGSize(width: 1, height: 1))) }
    }

    @Test(arguments: [UITraitEnvironmentLayoutDirection.leftToRight, .rightToLeft]) func theAreaIsMarkedWhereTheFingerIs(
        direction: UITraitEnvironmentLayoutDirection
    ) async {
        let model = OverlayModel(state: OverlayState())
        model.stage = CGSize(width: 390, height: 844)
        model.startCapture()
        model.markedZone = zone
        let drawn = await accent(ZonePicker(model: model), direction)
        #expect(drawn == zone, "\(drawn)")
        model.cancelCapture()
    }

    /// 3 points from the area, so none of it is in the recording, which is cut to whole pixels of the video.
    @Test(arguments: [UITraitEnvironmentLayoutDirection.leftToRight, .rightToLeft]) func theLineOfARecordingGoesRoundTheArea(
        direction: UITraitEnvironmentLayoutDirection
    ) async {
        let drawn = await accent(RecordingFrame(zone: zone), direction)
        #expect(drawn == zone.insetBy(dx: -5, dy: -5), "\(drawn)")
    }

    /// The first of a row at the left, and an offset to the right: a picture goes with the finger.
    @Test(arguments: [UITraitEnvironmentLayoutDirection.leftToRight, .rightToLeft]) func aRowBeginsAtTheLeft(
        direction: UITraitEnvironmentLayoutDirection
    ) async {
        let drawn = await accent(
            HStack(spacing: 0) {
                Color(red: 1, green: 0, blue: 0).frame(width: 20, height: 20).offset(x: 100, y: -50)
                Spacer()
            }.frame(width: 390, height: 844),
            direction
        )
        #expect(drawn == CGRect(x: 100, y: 362, width: 20, height: 20), "\(drawn)")
    }

    @Test(arguments: [UITraitEnvironmentLayoutDirection.leftToRight, .rightToLeft]) func thePanelGoesBesideTheBar(
        direction: UITraitEnvironmentLayoutDirection
    ) async {
        let place = OverlayModel.PanelPlace(x: 40, width: 200, anchor: CGPoint(x: 240, y: 400), top: 60, bottom: 700)
        let drawn = await accent(BesideBar(place: place) { Color(red: 1, green: 0, blue: 0).frame(height: 100) }, direction)
        #expect(drawn == CGRect(x: 40, y: 350, width: 200, height: 100), "\(drawn)")
    }
}
#endif
