#if os(iOS)
import SwiftUI

/// What goes with a card, in small: the capture itself, or a drawing of a movie or of a voice note.
struct AttachmentThumbnail: View {
    static let side: CGFloat = 36
    /// How high each bar of the drawing of a voice note is, from 0 to 1.
    private static let voiceLevels = [0.4, 1, 0.6, 0.8]

    let file: URL

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        shape.fill(Theme.surface2)
            .frame(width: Self.side, height: Self.side)
            .overlay {
                if let image = Thumbnails.image(file) {
                    Image(uiImage: image).resizable().scaledToFill().frame(width: Self.side, height: Self.side)
                } else if file.isMovie {
                    Icon(name: "play", size: 14)
                } else {
                    voiceNote
                }
            }
            .clipShape(shape)
            .overlay(shape.strokeBorder(Theme.border, lineWidth: 1))
            .accessibilityHidden(true)
    }

    private var voiceNote: some View {
        HStack(spacing: 2) {
            ForEach(Array(Self.voiceLevels.enumerated()), id: \.offset) { _, level in
                RoundedRectangle(cornerRadius: 1).fill(Theme.accent).frame(width: 2, height: 4 + 12 * level)
            }
        }
    }
}
#endif
