#if os(iOS)
import SwiftUI

/// Puts a panel beside the bar: as high as its button is, as far as there is room.
///
/// One that is taller than the room gets all of it, and what is in it scrolls.
struct BesideBar: SwiftUI.Layout {
    let place: OverlayModel.PanelPlace

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        proposal.replacingUnspecifiedDimensions()
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let room = max(0, place.bottom - place.top)
        for panel in subviews {
            let wantedHeight = panel.sizeThatFits(ProposedViewSize(width: place.width, height: room)).height
            let height = min(wantedHeight, room)
            let y = min(max(place.anchor.y - height / 2, place.top), place.bottom - height)
            panel.place(
                at: CGPoint(x: bounds.minX + place.x, y: bounds.minY + y),
                anchor: .topLeading,
                proposal: ProposedViewSize(width: place.width, height: height)
            )
        }
    }
}
#endif
