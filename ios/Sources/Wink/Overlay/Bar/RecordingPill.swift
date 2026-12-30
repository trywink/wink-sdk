#if os(iOS)
import SwiftUI

/// The time of the recording.
///
/// A tap stops it.
struct RecordingPill: View {
    @ObservedObject var model: OverlayModel
    /// Its place among the hit areas.
    ///
    /// When the bar changes there are two for a moment, and the one that goes must not take the place of the one that comes.
    @State private var id = UUID()

    var body: some View {
        let elapsed = RecordingCountdown.Limit.video.elapsed(remaining: model.screenRecording.remaining)
        Button {
            model.stopRecording()
        } label: {
            face(elapsed)
        }
        .buttonStyle(.plain)
        .disabled(model.screenRecording.phase != .recording)
        .accessibilityLabel(L("Stop recording"))
        .accessibilityValue(spokenElapsedTime(elapsed))
        .accessibilityIdentifier("wink.recording-pill")
        .onGeometryChange(for: CGRect.self) {
            $0.frame(in: .global)
        } action: { frame in
            HitAreas.pills[id] = frame
        }
        .onDisappear { HitAreas.pills[id] = nil }
    }

    private func face(_ elapsed: Int) -> some View {
        HStack(spacing: 6) {
            Circle().fill(Theme.onAccent).frame(width: 7, height: 7)
            Text(verbatim: clock(TimeInterval(elapsed)))
                .typeset(.tooltip)
                .monospacedDigit()
                .lineLimit(1)
        }
        .foregroundStyle(Theme.onAccent)
        .padding(.horizontal, 10)
        .frame(minHeight: 30)
        .background(Theme.accent, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .touchArea(CGSize(width: 44, height: 30))
    }
}

/// Returns the time that a recording has lasted, as VoiceOver reads it: a duration, and not a time of the day.
func spokenElapsedTime(_ seconds: Int) -> String {
    let time = Duration.seconds(seconds).formatted(.units(allowed: [.minutes, .seconds], width: .wide).locale(Wink.locale))
    return L("Elapsed · \(time)")
}
#endif
