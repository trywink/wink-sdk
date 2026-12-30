#if os(iOS)
import UIKit

/// Makes the sheet of the connections as tall as its form.
///
/// UIKit presents the sheet. The height is that of the form with its navigation bar, and the form scrolls where there is less room.
@available(iOS 26, *)
@MainActor
final class ConnectionSheetSize {
    private weak var sheet: UISheetPresentationController?
    private var height: CGFloat?

    func attach(to sheet: UISheetPresentationController?) {
        self.sheet = sheet
        sheet?.detents = [
            .custom { [weak self] context in
                min(self?.height ?? context.maximumDetentValue, context.maximumDetentValue)
            }
        ]
    }

    func update(_ height: CGFloat) {
        let newHeight = ceil(height)
        guard newHeight > 0, newHeight != self.height else { return }
        self.height = newHeight
        sheet?.invalidateDetents()
    }
}
#endif
