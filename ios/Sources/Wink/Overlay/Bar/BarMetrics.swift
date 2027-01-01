import CoreGraphics

/// The sizes of the mark and its bar, in points.
enum BarMetrics {
    // MARK: The mark

    static let markSide: CGFloat = 64
    /// «Close», in the place of the mark while the bar is open.
    static let closeSide: CGFloat = 56
    /// Between the mark and the safe area, where it settles.
    static let markMargin: CGFloat = 16

    // MARK: The open bar

    /// How tall it is.
    ///
    /// What the computer takes never changes it, as to capture and to record are always there.
    static let height: CGFloat = 420
    /// How tall it is with its buttons closer together.
    static let compactHeight: CGFloat = 352
    /// How tall it is while it is folded and the screen is recorded.
    static let miniHeight: CGFloat = 188
    static let compactMiniHeight: CGFloat = 166
    /// Writing adds one button to the drawing tools, with the same gap as the eraser.
    static let drawingHeight: CGFloat = miniHeight + buttonSide + 4
    /// The compact and horizontal drawing tools share the same gaps and mark slot.
    static let drawingGap: CGFloat = 4
    static let drawingMarkGap: CGFloat = 8
    static let compactDrawingPadding: CGFloat = 6
    static let flatDrawingPadding: CGFloat = 4
    private static let drawingRest = 2 * margin + 2 * drawingGap + drawingMarkGap + closeSide
    static let compactDrawingHeight = drawingRest + 2 * compactDrawingPadding + 3 * compactButtonHeight
    static let flatDrawingRest = drawingRest + 2 * flatDrawingPadding
    static let width: CGFloat = 72
    /// Between the open bar and the safe area or the keyboard.
    static let margin: CGFloat = 8
    /// From the end of the bar to the centre of «Close»: its padding, and half of it.
    static let markInset: CGFloat = 8 + closeSide / 2
    /// From the centre of «Close» to that of «Queue»: half of each, and what is between them.
    static let distanceToQueue: CGFloat = closeSide / 2 + 4 + 8 + buttonSide / 2
    /// From the centre of «Close» to that of «Chat», which comes after «Queue».
    static let distanceToChat: CGFloat = distanceToQueue + buttonSide + 8

    // MARK: Its buttons

    static let buttonSide: CGFloat = 48
    /// The height of a button when they are closer together.
    static let compactButtonHeight: CGFloat = 44
    /// All but «Close».
    static let buttonCount = 6
    /// The length of the bar that lies down without its buttons: the padding of its ends and of its two groups, four gaps, and «Close».
    static let flatRest: CGFloat = 2 * 8 + 2 * 8 + 4 * 6 + closeSide
    /// Between the bar or the mark, and what hangs beside it.
    static let labelGap: CGFloat = 12
}
