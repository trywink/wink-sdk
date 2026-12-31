#if os(iOS)
import SwiftUI

/// «Inbox»: what is to send, what the agent is on, and what it did in the last day.
///
/// It is as tall as its rows, as far as there is room, and then they scroll under its header.
struct QueueSheet: View {
    enum Tab { case all, toSend, inProgress }

    @ObservedObject var model: OverlayModel
    @ObservedObject var state: OverlayState
    @State private var tab = Tab.all
    @State private var listHeight: CGFloat = 0
    @State private var headerHeight: CGFloat = 96

    private let shape = RoundedRectangle(cornerRadius: 22, style: .continuous)

    var body: some View {
        ScrollView {
            QueueList(model: model, state: state, tab: tab)
                .padding(.bottom, 20)
                .onGeometryChange(for: CGFloat.self, of: \.size.height) { listHeight = $0 }
                .padding(.top, headerHeight)
        }
        .scrollIndicators(.hidden)
        .frame(maxHeight: listHeight + headerHeight)
        .overlay(alignment: .top) { header }
        // The rows scroll as far as the bottom edge: only the last one has a margin under it.
        .padding([.horizontal, .top], 20)
        .clipShape(shape)
        .elevated(shape)
        .onAppear { state.refresh() }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            QueueHeader(model: model, state: state)
            if let notice = state.inboxNotice {
                Text(verbatim: notice.text)
                    .typeset(.caption)
                    .foregroundStyle(Theme.text2)
                    .lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("wink.inbox-notice")
            }
            QueueTabs(state: state, draftCount: model.savedDrawings.count, tab: $tab)
        }
        .padding(.bottom, 8)
        .onGeometryChange(for: CGFloat.self, of: \.size.height) { headerHeight = $0 }
        .background(Theme.bg)
        .contentShape(Rectangle())
    }
}
#endif
