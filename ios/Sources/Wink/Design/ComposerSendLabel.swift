#if os(iOS)
import SwiftUI

/// The face of «Send», with its word when there is room, and only with its arrow when there is not.
struct ComposerSendLabel: View {
    let isEnabled: Bool

    var body: some View {
        ViewThatFits(in: .horizontal) {
            PinkPill(icon: "send", title: L("Send"), isEnabled: isEnabled).fixedSize()
            Icon(name: "send", size: 18, color: isEnabled ? Theme.onAccent : Theme.text2, stroke: 2.2)
                .frame(width: 36, height: 36)
                .background(isEnabled ? Theme.accent : Theme.surface2, in: Circle())
                .touchArea(CGSize(width: 36, height: 36))
        }
        .accessibilityLabel(L("Send"))
    }
}
#endif
