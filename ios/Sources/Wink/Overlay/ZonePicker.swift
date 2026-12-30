#if os(iOS)
import SwiftUI

/// Asks what to capture or to record: a drag marks an area, and a tap is for the whole screen.
struct ZonePicker: View {
    @ObservedObject var model: OverlayModel
    /// It is false again even when the system takes the finger away, which ends no gesture.
    @GestureState private var isDragging = false
    @State private var trace = CaptureArea.Trace.idle

    private var canMark: Bool { model.isCapturing || model.screenRecording.canStart }

    var body: some View {
        ZStack(alignment: .topLeading) {
            shade
            if let zone = model.markedZone { mark(zone) }
            VStack {
                instructions
                Spacer()
                controls
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .ignoresSafeArea()
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape) { model.cancelZone() }
    }
}

// MARK: - Marking an area

extension ZonePicker {
    private var shade: some View {
        Color.black.opacity(0.35)
            .contentShape(Rectangle())
            .gesture(drag)
            .onChange(of: isDragging) { _, isDragging in
                guard !isDragging else { return }
                trace = .idle
                if canMark { model.markedZone = nil }
            }
            .allowsHitTesting(canMark)
    }

    private var drag: some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .global)
            .updating($isDragging) { _, isDragging, _ in isDragging = true }
            .onChanged { value in
                let start = value.startLocation
                trace.update(from: start, to: value.location)
                model.markedZone = CGRect(
                    x: min(start.x, value.location.x),
                    y: min(start.y, value.location.y),
                    width: abs(value.location.x - start.x),
                    height: abs(value.location.y - start.y)
                )
            }
            .onEnded { value in
                let scale = UIScreen.main.scale
                model.take(marked: trace.finish(from: value.startLocation, to: value.location, in: model.stage, scale: scale))
            }
    }

    private func mark(_ zone: CGRect) -> some View {
        Rectangle()
            .fill(Color.white.opacity(0.08))
            .overlay(Rectangle().strokeBorder(Theme.accent, style: StrokeStyle(lineWidth: 2, dash: [7, 5])))
            .frame(width: zone.width, height: zone.height)
            .position(x: zone.midX, y: zone.midY)
            .allowsHitTesting(false)
    }
}

// MARK: - What it says

extension ZonePicker {
    private var instructions: some View {
        Tooltip(text: L("Drag an area or tap for everything"))
            .padding(.top, model.insets.top + 12)
    }

    private var controls: some View {
        VStack(spacing: 8) {
            if !model.isCapturing, let microphoneHint {
                Text(microphoneHint)
                    .typeset(.caption)
                    .foregroundStyle(Theme.text2)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 0) {
                CloseButton(identifier: "wink.zone-cancel") { model.cancelZone() }
                Spacer(minLength: 0)
                wholeScreenButton
            }
        }
        .padding(16)
        .elevated(RoundedRectangle(cornerRadius: 22, style: .continuous))
        .frame(maxWidth: OverlayModel.PanelMetrics.maximumWidth)
        .padding(.horizontal, OverlayModel.PanelMetrics.margin)
        // Over the keyboard of the app too.
        .padding(.bottom, model.panelInsets.bottom)
    }

    private var wholeScreenButton: some View {
        Button {
            model.take(marked: .whole)
        } label: {
            TextButton(title: L("Whole screen"))
        }
        .buttonStyle(.plain)
        .disabled(!canMark)
        .accessibilityIdentifier("wink.zone-whole")
    }

    /// What the user should know of the microphone before they record.
    private var microphoneHint: String? {
        let recording = model.screenRecording
        if recording.notice == .startFailed { return L("Couldn’t start recording. Try again.") }
        if recording.permissionRequest != nil { return L("Waiting for permission…") }
        switch recording.access {
        case .unavailable: return L("Microphone unavailable.")
        case .denied: return L("Allow microphone access in Settings.")
        case .ask, .granted: return recording.notice == .microphoneOff ? L("Microphone unavailable.") : nil
        }
    }
}
#endif
