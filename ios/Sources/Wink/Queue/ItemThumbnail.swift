#if os(iOS)
import SwiftUI

/// The thumbnail of a task: its capture, ▶ for a video, a waveform for a voice note, or lines for a text.
struct ItemThumbnail: View {
    private static let side: CGFloat = 56
    private static let waveform = [0.35, 0.8, 0.5, 1, 0.65, 0.3]

    let item: QueueItem

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        shape.fill(Theme.surface2)
            .frame(width: Self.side, height: Self.side)
            .overlay { content }
            .clipShape(shape)
            .accessibilityHidden(true)
    }

    @ViewBuilder private var content: some View {
        switch item.media {
        case .capture(let name): capture(name)
        case .video: Icon(name: "play", size: 18)
        case .voice: voiceNote
        case .text: lines([40, 28, 34])
        }
    }

    @ViewBuilder private func capture(_ name: String) -> some View {
        if let image = Thumbnails.image(Wink.outbox.appendingPathComponent(item.id).appendingPathComponent(name)) {
            Image(uiImage: image)
                .resizable()
                .scaledToFill()
                .frame(width: Self.side, height: Self.side)
        } else {
            // One that was sent from outside the app is only on the computer.
            lines([40, 28])
                .padding(.leading, 8)
                .padding(.top, 10)
                .frame(width: Self.side, height: Self.side, alignment: .topLeading)
        }
    }

    private var voiceNote: some View {
        HStack(spacing: 3) {
            ForEach(Self.waveform.indices, id: \.self) { index in
                RoundedRectangle(cornerRadius: 1.5)
                    .fill(Theme.accent)
                    .frame(width: 3, height: 6 + 16 * Self.waveform[index])
            }
        }
    }

    private func lines(_ widths: [CGFloat]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(widths, id: \.self) { width in
                Capsule().fill(Theme.skeleton).frame(width: width, height: 6)
            }
        }
    }
}
#endif
