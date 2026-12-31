#if os(iOS)
import SwiftUI

/// The open panel.
///
/// On an iPad it is beside the bar: it comes out of its button, and goes back into it. On an iPhone it is at the top of the screen.
struct PanelLayer: View {
    @ObservedObject var model: OverlayModel
    @ObservedObject var state: OverlayState
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack(alignment: .topLeading) {
            if let panel = model.panel, let identity = model.panelIdentity {
                placed(panel, identity).id(identity)
            } else if let failure = model.recordingFailure {
                // What was started from the mark has no panel to say it in.
                notice(failure)
            }
        }
        .animation(BarLayer.animation, value: model.panelIdentity)
        .animation(BarLayer.keyboardAnimation, value: model.keyboardTop)
        .ghostWhileDragged(model)
    }

    @ViewBuilder private func placed(_ panel: OverlayModel.Panel, _ identity: OverlayModel.PanelIdentity) -> some View {
        if model.opensBesideBar, let anchor = model.anchor {
            let place = model.panelPlace(for: anchor)
            BesideBar(place: place) { content(of: panel, identity) }
                .transition(growth(from: place.anchor))
        } else {
            content(of: panel, identity)
                .frame(maxWidth: OverlayModel.PanelMetrics.maximumWidth)
                .padding(model.panelInsets)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .transition(.identity)
        }
    }

    /// Returns how a panel comes out of its button, and goes back.
    private func growth(from anchor: CGPoint) -> AnyTransition {
        guard !reduceMotion else { return .opacity }
        let unitPoint = UnitPoint(x: anchor.x / max(model.stage.width, 1), y: anchor.y / max(model.stage.height, 1))
        return .scale(scale: 0.9, anchor: unitPoint).combined(with: .opacity)
    }

    private func content(of panel: OverlayModel.Panel, _ identity: OverlayModel.PanelIdentity) -> some View {
        VStack(spacing: 8) {
            if let failure = model.recordingFailure { RecordingNotice(model: model, failure: failure) }
            if model.isRecording { RecordingPill(model: model).frame(minHeight: 44) }
            switch panel {
            case .card:
                Card(model: model, voice: model.voice, state: state)
            case .queue:
                QueueSheet(model: model, state: state)
            case .conversation(let id):
                if let item = state.items.first(where: { $0.id == id }) {
                    ConversationCard(model: model, voice: model.voice, state: state, item: item)
                }
            }
        }
        .onGeometryChange(for: CGRect.self) {
            $0.frame(in: .global)
        } action: { frame in
            // One that goes as the next one comes no longer takes touches.
            if model.panelIdentity == identity { HitAreas.panel = frame }
        }
        .accessibilityElement(children: .contain)
        // The bar beside it can still be used.
        .accessibilityAddTraits(model.opensBesideBar ? [] : .isModal)
        .accessibilityAction(.escape) { model.escape() }
    }

    private func notice(_ failure: RecordingFile.Failure) -> some View {
        RecordingNotice(model: model, failure: failure)
            .onGeometryChange(for: CGRect.self) {
                $0.frame(in: .global)
            } action: { frame in
                if model.panel == nil, model.recordingFailure != nil { HitAreas.panel = frame }
            }
            .frame(maxWidth: OverlayModel.PanelMetrics.maximumWidth)
            .padding(.horizontal, OverlayModel.PanelMetrics.margin)
            .padding(.top, model.panelInsets.top)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
}

/// Says why there is no recording, or no voice note.
private struct RecordingNotice: View {
    @ObservedObject var model: OverlayModel
    let failure: RecordingFile.Failure

    /// The keyboard leaves very little room, as on an iPhone on its side.
    private var isCompact: Bool { (model.keyboardTop ?? model.stage.height) < 200 }

    private var text: String {
        switch failure {
        case .tooManyAttachments: L("You can attach up to 32 files per message.")
        case .alreadyHasMovie: L("This message already has a recording.")
        case .cannotReplaceGroup: L("You can edit the text of this message and keep its attachments.")
        case .drawingInProgress: L("Send, save or erase your drawing before opening another draft.")
        case .cannotSaveDraft: L("Couldn’t save the draft. Try again.")
        case .cannotCapture: L("Couldn’t capture the drawing. Try again.")
        case .cannotSave: L("Couldn’t save the recording. Try again.")
        case .invalidRecording: L("Wink could not read this attachment. Try another file.")
        }
    }

    var body: some View {
        HStack(spacing: 8) {
            Text(text)
                .typeset(.caption)
                .foregroundStyle(Theme.text)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("wink.recording-error")
            CloseButton(identifier: "wink.close-recording-error") { model.recordingFailure = nil }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, isCompact ? 2 : 8)
        .elevated(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .accessibilityAction(.escape) { model.recordingFailure = nil }
    }
}
#endif
