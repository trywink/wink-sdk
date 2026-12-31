#if os(iOS)
import SwiftUI

/// The rows of the inbox, by section: the follow-ups, what is to send, what is in progress and what is done.
struct QueueList: View {
    @ObservedObject var model: OverlayModel
    @ObservedObject var state: OverlayState
    let tab: QueueSheet.Tab
    /// The row that shows its buttons, after a long press.
    @State private var actionsFor: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if showsDrafts { drafts }
            if !followUps.isEmpty { section(L("Follow-ups"), followUps, areFollowUps: true) }
            if !toSend.isEmpty { section(tab == .all ? L("To send") : nil, toSend) }
            if !inProgress.isEmpty { section(tab == .all || !followUps.isEmpty ? L("In progress") : nil, inProgress) }
            if !finished.isEmpty { section(L("Done"), finished) }
            if isEmpty { emptyNotice }
        }
        // One that is ticked, or comes back, fades from a section to the other.
        .animation(.easeOut(duration: 0.2), value: state.followUps.map(\.id))
    }

    private var showsDrafts: Bool { tab == .all && !model.savedDrawings.isEmpty }

    private var drafts: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(L("Drafts"))
                .textCase(.uppercase)
                .typeset(.overline)
                .foregroundStyle(Theme.text2)
                .accessibilityAddTraits(.isHeader)
            ForEach(Array(model.savedDrawings.enumerated()), id: \.element.id) { index, drawing in
                let words = drawing.card.text.trimmingCharacters(in: .whitespacesAndNewlines)
                let title = words.isEmpty ? L("Drawing \(index + 1)") : words
                Button {
                    model.resumeDrawing(drawing.id)
                } label: {
                    HStack(spacing: 12) {
                        if let file = drawing.card.media.files.last(where: { !$0.isMovie }), let image = Thumbnails.image(file) {
                            Image(uiImage: image)
                                .resizable()
                                .scaledToFill()
                                .frame(width: 56, height: 56)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                                .accessibilityHidden(true)
                        }
                        Text(verbatim: title)
                            .typeset(.itemTitle)
                            .foregroundStyle(Theme.text)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    }
                    .padding(12)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(title)
                .accessibilityHint(L("Resume this draft"))
                .accessibilityIdentifier("wink.saved-drawing")
            }
        }
    }

    private var emptyNotice: some View {
        Text(L("Nothing in the queue"))
            .typeset(.caption)
            .foregroundStyle(Theme.text2)
            .frame(maxWidth: .infinity)
            .padding(.top, 24)
            .padding(.bottom, 4)
    }

    private func section(_ title: String?, _ items: [QueueItem], areFollowUps: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let title {
                Text(title)
                    .textCase(.uppercase)
                    .typeset(.overline)
                    .foregroundStyle(Theme.text2)
                    .accessibilityAddTraits(.isHeader)
            }
            ForEach(items) { row($0, isFollowUp: areFollowUps) }
        }
    }

    private func row(_ item: QueueItem, isFollowUp: Bool) -> some View {
        let showsPending = isFollowUp && item.isFinished && !Wink.courier.awaitsResend(item.id)
        let resolve = { withAnimation(.easeOut(duration: 0.2)) { state.resolve(item.id) } }
        return QueueRow(
            item: item,
            question: state.awaitedQuestion(in: item),
            pending: showsPending ? state.pendingMessage(in: item.id) : nil,
            light: state.light,
            model: model,
            isShowingActions: actionsFor == item.id,
            resolve: isFollowUp && state.hasSettled(item) ? resolve : nil,
            toggleActions: { withAnimation(.snappy(duration: 0.2)) { actionsFor = actionsFor == item.id ? nil : item.id } }
        )
    }
}

// MARK: - What goes in each section

extension QueueList {
    /// The follow-ups.
    ///
    /// In «In progress», only those with something that the agent has not finished.
    private var followUps: [QueueItem] {
        switch tab {
        case .all: state.followUps
        case .toSend: []
        case .inProgress: state.followUps.filter { $0.isInProgress || state.pendingMessage(in: $0.id) != nil }
        }
    }

    private var toSend: [QueueItem] { tab == .inProgress ? [] : state.toSend }

    private var inProgress: [QueueItem] { tab == .toSend ? [] : withoutFollowUps(state.inProgress) }

    private var finished: [QueueItem] { tab == .all ? withoutFollowUps(state.finished) : [] }

    private var isEmpty: Bool { !showsDrafts && followUps.isEmpty && toSend.isEmpty && inProgress.isEmpty && finished.isEmpty }

    private func withoutFollowUps(_ items: [QueueItem]) -> [QueueItem] {
        let ids = Set(state.followUps.map(\.id))
        return items.filter { !ids.contains($0.id) }
    }
}
#endif
