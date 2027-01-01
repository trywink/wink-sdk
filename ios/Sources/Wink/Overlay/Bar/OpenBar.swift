#if os(iOS)
import SwiftUI

/// The open bar: two groups of buttons, «Chat», «Inbox», and «Close» where the mark was.
///
/// Its parts are one list, which is turned round when the bar opens downwards. Each part is still the same view after that, so a
/// finger that drags the bar across the middle of the screen does not lose it.
struct OpenBar: View {
    private enum Part {
        case capture, draw, chat, queue, close
    }

    @ObservedObject var model: OverlayModel
    @ObservedObject var state: OverlayState
    /// The bar lies down.
    ///
    /// It is given, so that while it closes it keeps the shape that it had.
    let isFlat: Bool

    var body: some View {
        let isMini = model.isBarMini
        layout {
            ForEach(parts, id: \.self) { part in
                switch part {
                case .capture: captureGroup
                case .draw: drawGroup
                case .chat: chat
                case .queue: queue
                case .close:
                    if isMini {
                        // The 64-point mark extends four points past each end of its 56-point slot.
                        CompactMark(model: model, state: state)
                            .frame(
                                width: usesDrawingSlot && isFlat ? BarMetrics.closeSide : nil,
                                height: usesDrawingSlot && !isFlat ? BarMetrics.closeSide : nil
                            )
                    } else {
                        close
                    }
                }
            }
        }
        .padding(isFlat ? .horizontal : .vertical, isMini && !usesDrawingSlot ? 4 : BarMetrics.margin)
        .frame(width: isFlat ? model.flatBarWidth : BarMetrics.width, height: isFlat ? BarMetrics.width : nil)
        .elevated(Capsule())
    }

    private var usesDrawingSlot: Bool { model.showsDrawingBar && (isFlat || model.isBarCompact) }

    private var layout: AnyLayout {
        let spacing: CGFloat = usesDrawingSlot ? BarMetrics.drawingMarkGap : (isFlat ? 6 : (model.isBarCompact ? 2 : 8))
        return isFlat ? AnyLayout(HStackLayout(spacing: spacing)) : AnyLayout(VStackLayout(spacing: spacing))
    }

    /// Its parts, from the top or from the left.
    ///
    /// «Close» is next to the edge that the bar grows from.
    private var parts: [Part] {
        let parts: [Part] = model.isBarMini ? [.draw, .close] : [.capture, .draw, .chat, .queue, .close]
        let endsWithClose = isFlat ? model.isOnRight : model.growsUp
        return endsWithClose ? parts : parts.reversed()
    }
}

// MARK: - Its parts

extension OpenBar {
    private var captureGroup: some View {
        group {
            tool("capture", L("Capture"), label: restingLabel(L("Capture"))) {
                model.startCapture()
            } face: {
                Icon(name: "capture")
            }
            recordButton
        }
    }

    private var recordButton: some View {
        let isRecording = model.isRecording
        return tool(
            "record",
            isRecording ? L("Stop recording") : L("Record screen"),
            label: isRecording ? .time : restingLabel(L("Record screen"))
        ) {
            model.toggleRecording()
        } face: {
            if isRecording {
                Circle().fill(Theme.accent).overlay(Icon(name: "stop", color: Theme.onAccent))
            } else {
                RecordIcon()
            }
        }
    }

    private var drawGroup: some View {
        group {
            drawButton
            tool("erase", L("Erase strokes"), label: restingLabel(L("Erase strokes"))) {
                model.eraseStrokes()
            } face: {
                Icon(name: "erase", color: state.hasStrokes ? Theme.text : Theme.iconMuted)
            }
            .disabled(!state.hasStrokes)
            if model.showsDrawingBar { chat }
        }
    }

    private var drawButton: some View {
        let isDrawing = model.isDrawing
        return tool("draw", isDrawing ? L("Stop drawing") : L("Draw"), label: drawLabel) {
            model.toggleDrawing()
        } face: {
            if isDrawing {
                Circle().fill(Theme.selectedBg).overlay(Icon(name: "draw", color: Theme.selectedFg))
            } else {
                Icon(name: "draw")
            }
        }
    }

    private var drawLabel: BarButtonLabel? {
        if model.isBarMini { return nil }
        return model.isDrawing ? .words(L("Drawing")) : restingLabel(L("Draw"))
    }

    private var chat: some View {
        let isSelected = model.anchor == .chat
        let name = model.showsDrawingBar ? L("Write a message") : L("Chat")
        return tool("chat", name, label: restingLabel(name)) {
            model.toggleChat()
        } face: {
            SelectableIcon(name: "chat", isSelected: isSelected)
        }
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    private var queue: some View {
        let isSelected = model.anchor == .queue
        let count = state.waitingCount
        return tool("queue", L("Inbox"), label: restingLabel(L("Inbox")), count: count) {
            model.toggleQueue()
        } face: {
            SelectableIcon(name: "queue", isSelected: isSelected)
        }
        .accessibilityValue(count > 0 ? "\(count)" : "")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    /// In the place of the mark.
    ///
    /// For the tests of an app they are the same control.
    private var close: some View {
        let isTight = model.isBarCompact || isFlat
        return tool("mark", L("Close"), label: restingLabel(L("Close")), side: BarMetrics.closeSide) {
            model.toggleOpen()
        } face: {
            CloseMark(side: BarMetrics.closeSide, isMirrored: !model.isOnRight)
        }
        .padding(model.growsUp ? .top : .bottom, isTight ? 0 : 4)
    }
}

// MARK: - What they are made of

extension OpenBar {
    /// Buttons that go together.
    private func group<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        let isCompact = model.isBarCompact
        let gap: CGFloat = usesDrawingSlot ? BarMetrics.drawingGap : (isFlat || isCompact ? 0 : 4)
        let layout = isFlat ? AnyLayout(HStackLayout(spacing: gap)) : AnyLayout(VStackLayout(spacing: gap))
        let padding: CGFloat =
            usesDrawingSlot
            ? (isFlat ? BarMetrics.flatDrawingPadding : BarMetrics.compactDrawingPadding)
            : (isCompact && !isFlat ? 2 : 4)
        let side = BarMetrics.closeSide
        return layout(content)
            .padding(isFlat ? .horizontal : .vertical, padding)
            .background(Capsule().fill(Theme.surface).frame(width: isFlat ? nil : side, height: isFlat ? side : nil))
    }

    /// Returns the words beside a button, which are there only while nothing is going on and the bar stands up.
    private func restingLabel(_ words: String) -> BarButtonLabel? {
        let isAtRest = !model.isRecording && !model.isDrawing
        return isAtRest && !isFlat ? .words(words) : nil
    }

    /// Returns a button of the bar.
    ///
    /// - Parameters:
    ///   - option: Its name in `ui/options.json`, which is the same on the web.
    ///   - name: What VoiceOver reads.
    ///   - label: What is beside it now.
    ///   - count: Its counter.
    ///   - side: Its size.
    ///   - action: What a tap does.
    ///   - face: How it looks.
    /// - Returns: The button, for a bar that stands or lies as this one does.
    private func tool<Face: View>(
        _ option: String,
        _ name: String,
        label: BarButtonLabel?,
        count: Int = 0,
        side: CGFloat = BarMetrics.buttonSide,
        action: @escaping () -> Void,
        @ViewBuilder face: () -> Face
    ) -> some View {
        BarButton(
            model: model,
            option: option,
            name: name,
            label: label,
            count: count,
            side: side,
            isFlat: isFlat,
            face: face(),
            action: action
        )
    }
}

/// An icon that is filled while the panel of its button is open.
private struct SelectableIcon: View {
    let name: String
    let isSelected: Bool

    var body: some View {
        ZStack {
            Circle().fill(Theme.selectedBg).opacity(isSelected ? 1 : 0)
            Icon(name: name, color: isSelected ? Theme.selectedFg : Theme.text)
        }
        .animation(BarLayer.animation, value: isSelected)
    }
}
#endif
