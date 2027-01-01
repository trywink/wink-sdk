#if os(iOS)
import AVFoundation
import SwiftUI
import UIKit

/// Everything that Wink draws over the app: the strokes, the bar, the open panel, and the choice of an area.
struct WinkOverlay: View {
    /// The space of the whole window, where the areas and the drags are measured.
    static let coordinateSpace = "wink"

    @ObservedObject var state: OverlayState
    @StateObject private var model = OverlayModel(state: Wink.state)

    var body: some View {
        // It measures the window, whatever a panel needs: one can be taller than what the keyboard leaves.
        Color.clear
            .overlay(alignment: .topLeading) { layers }
            .coordinateSpace(name: Self.coordinateSpace)
            // The keyboard moves nothing by itself: the model says what gets out of its way.
            .ignoresSafeArea()
            .onGeometryChange(for: CGSize.self) {
                $0.size
            } action: { size in
                model.stage = size
                model.observeScene()
            }
            .onReceive(Wink.sceneCheck) { _ in
                model.observeScene()
            }
            .onAppear {
                model.observeScene()
                state.startWatching()
                model.restoreDraft()
            }
            .onReceive(Self.didBecomeActive) { _ in model.resumeRecordings() }
            .onReceive(Self.didEnterBackground) { _ in model.cancelPreparation() }
            .onReceive(Self.didChangeAudioRoute) { _ in model.refreshMicrophone() }
            .onChange(of: state.items) {
                closeGoneFile()
                closeGoneConversation()
            }
            .onChange(of: state.messages) { closeGoneFile() }
            // The bar and the panels keep their shape up to this size of the text.
            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }

    @ViewBuilder private var layers: some View {
        CanvasView(isDrawing: model.isDrawing)
            .opacity(model.isDrawing || state.hasStrokes ? 1 : 0)
            .allowsHitTesting(model.isDrawing)
            .ignoresSafeArea()
        if model.isRecording, let zone = model.screenRecording.area {
            RecordingFrame(zone: zone)
        }
        if model.closesOnTapOutside { tapOutside }
        if model.panel == nil || model.opensBesideBar || model.isSubmittingCard { bar }
        if !model.isSubmittingCard { panel }
        if isChoosing { ZonePicker(model: model) }
        viewer
    }

    /// The user is choosing what to capture or to record.
    private var isChoosing: Bool { model.isChoosingZone || model.isCapturing }
}

// MARK: - Its layers

extension WinkOverlay {
    /// The rest of the screen, under a panel that a tap there closes.
    private var tapOutside: some View {
        Color.clear
            .contentShape(Rectangle())
            .ignoresSafeArea()
            .onTapGesture { model.tapOutside() }
            .accessibilityHidden(true)
    }

    private var bar: some View {
        let phase = model.screenRecording.phase
        return BarLayer(model: model, state: state)
            .disabled(model.isSubmittingCard || phase == .starting || phase == .cancelled)
            .opacity(isChoosing ? 0 : 1)
            .accessibilityHidden(isChoosing)
    }

    /// The open panel.
    ///
    /// It is still there while the user chooses what to capture, so that it keeps its place.
    private var panel: some View {
        PanelLayer(model: model, state: state)
            .opacity(model.isCapturing || state.isHidingTools ? 0 : 1)
            .accessibilityHidden(model.isCapturing)
    }

    /// The file that is seen over everything else: one of the card, or those of a task.
    @ViewBuilder private var viewer: some View {
        if let file = model.draftPreview {
            let files = model.previewFiles
            let others = files.first == file ? Array(files.dropFirst()) : []
            AttachmentViewer(file: file, others: others, insets: model.insets) { model.draftPreview = nil }
                .id(file)
                .transition(.opacity)
        } else if let item = model.viewedItem {
            let files = AttachmentViewer.files(of: item)
            if let first = files.first {
                AttachmentViewer(file: first, others: Array(files.dropFirst()), insets: model.insets) {
                    withAnimation(.easeOut(duration: 0.15)) { model.viewedItem = nil }
                }
                .id(item.id)
                .transition(.opacity)
            }
        }
    }
}

// MARK: - What it follows

extension WinkOverlay {
    private static let didBecomeActive = NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)
    private static let didEnterBackground = NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)
    private static let didChangeAudioRoute = NotificationCenter.default
        .publisher(for: AVAudioSession.routeChangeNotification)
        .receive(on: RunLoop.main)

    /// Closes the file of a task or of a message that is no longer in the queue.
    private func closeGoneFile() {
        guard let id = model.viewedItem?.id else { return }
        let isInQueue = state.items.contains { $0.id == id } || state.messages.values.joined().contains { $0.id == id }
        if !isInQueue { model.viewedItem = nil }
    }

    /// Closes the conversation of a task that is no longer in the queue.
    private func closeGoneConversation() {
        guard let id = model.conversationID else { return }
        if !state.items.contains(where: { $0.id == id }) { model.fold() }
    }
}
#endif
