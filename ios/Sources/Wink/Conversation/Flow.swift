#if os(iOS)
import SwiftUI

/// Puts views one after another, in as many rows as they need.
///
/// One that is wider than a row has a row for itself, and wraps its text.
struct Flow: SwiftUI.Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = rows(of: subviews, width: proposal.width ?? .infinity)
        let gaps = spacing * CGFloat(max(0, rows.count - 1))
        return CGSize(width: rows.map(\.width).max() ?? 0, height: rows.map(\.height).reduce(0, +) + gaps)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var top = bounds.minY
        for row in rows(of: subviews, width: bounds.width) {
            var leading = bounds.minX
            for item in row.items {
                let position = CGPoint(x: leading, y: top + (row.height - item.size.height) / 2)
                item.view.place(at: position, proposal: ProposedViewSize(item.size))
                leading += item.size.width + spacing
            }
            top += row.height + spacing
        }
    }
}

// MARK: - The rows

extension Flow {
    private struct Item {
        let view: LayoutSubview
        let size: CGSize
    }

    private struct Row {
        var items: [Item] = []
        var width: CGFloat = 0
        var height: CGFloat = 0

        mutating func append(_ item: Item, spacing: CGFloat) {
            width += (items.isEmpty ? 0 : spacing) + item.size.width
            height = max(height, item.size.height)
            items.append(item)
        }
    }

    private func rows(of subviews: Subviews, width: CGFloat) -> [Row] {
        var rows: [Row] = []
        for view in subviews {
            let item = Item(view: view, size: size(of: view, width: width))
            let fits = rows.last.map { $0.width + spacing + item.size.width <= width } ?? false
            if !fits { rows.append(Row()) }
            rows[rows.count - 1].append(item, spacing: spacing)
        }
        return rows
    }

    private func size(of view: LayoutSubview, width: CGFloat) -> CGSize {
        let ideal = view.sizeThatFits(.unspecified)
        return ideal.width > width ? view.sizeThatFits(ProposedViewSize(width: width, height: nil)) : ideal
    }
}
#endif
