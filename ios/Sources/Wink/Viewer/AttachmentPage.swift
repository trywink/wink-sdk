#if os(iOS)
import AVKit
import SwiftUI

/// A file over the whole screen: a picture that can be zoomed, or a video or a voice note that plays.
///
/// Pulled down far enough, it closes.
struct AttachmentPage: View {
    let file: URL
    let insets: UIEdgeInsets
    let close: () -> Void
    @State private var zoom = Zoom()
    /// How far down it is pulled.
    @State private var pull: CGFloat = 0
    @State private var player: AVPlayer?

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Theme.ink.opacity(0.92)
                .contentShape(Rectangle())
                .onTapGesture(perform: close)
                .accessibilityHidden(true)
            media
                .padding(.top, insets.top + 60)
                .padding(.bottom, max(insets.bottom, 16) + 16)
                .padding(.horizontal, 16)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .offset(y: pull)
                .opacity(1 - min(0.5, Double(pull) / 400))
            CloseButton(identifier: "wink.close-attachment", action: close)
                .padding(.top, insets.top + 12)
                .padding(.trailing, max(16, insets.right + 8))
        }
        .ignoresSafeArea()
        .onDisappear { stop() }
    }

    @ViewBuilder private var media: some View {
        switch AttachmentViewer.Kind(file) {
        case .video: playback(height: nil)
        case .audio: playback(height: 180)
        case .image, nil:
            if let image = UIImage(contentsOfFile: file.path) { picture(image) }
        }
    }

    private var pullToClose: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { pull = max(0, $0.translation.height) }
            .onEnded { value in
                let isFarEnough = value.translation.height > 120 || value.predictedEndTranslation.height > 300
                if isFarEnough {
                    close()
                } else {
                    withAnimation(.easeOut(duration: 0.2)) { pull = 0 }
                }
            }
    }
}

// MARK: - A video or a voice note

extension AttachmentPage {
    private func playback(height: CGFloat?) -> some View {
        VideoPlayer(player: player)
            .frame(height: height)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .onAppear { play() }
            .accessibilityLabel(AttachmentViewer.label(of: file))
            .gesture(pullToClose)
    }

    private func play() {
        let player = AVPlayer(url: file)
        self.player = player
        player.play()
    }

    private func stop() {
        player?.pause()
        player?.replaceCurrentItem(with: nil)
        player = nil
    }
}

// MARK: - A picture

extension AttachmentPage {
    /// How a picture is zoomed and moved, and how it was before the gesture on its way.
    private struct Zoom {
        static let maximum: CGFloat = 5
        static let doubleTap: CGFloat = 2.5

        var scale: CGFloat = 1
        var settledScale: CGFloat = 1
        var offset = CGSize.zero
        var settledOffset = CGSize.zero

        var isZoomed: Bool { scale > 1 }

        init(scale: CGFloat = 1) {
            self.scale = scale
            settledScale = scale
        }

        mutating func magnify(by magnification: CGFloat) {
            scale = max(1, min(Self.maximum, settledScale * magnification))
        }

        mutating func move(by translation: CGSize) {
            offset = CGSize(width: settledOffset.width + translation.width, height: settledOffset.height + translation.height)
        }
    }

    private func picture(_ image: UIImage) -> some View {
        Image(uiImage: image)
            .resizable()
            .scaledToFit()
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .scaleEffect(zoom.scale)
            .offset(zoom.offset)
            .gesture(magnify)
            .simultaneousGesture(zoom.isZoomed ? move : nil)
            .simultaneousGesture(zoom.isZoomed ? nil : pullToClose)
            .onTapGesture(count: 2) {
                withAnimation(.easeOut(duration: 0.2)) { zoom = Zoom(scale: zoom.isZoomed ? 1 : Zoom.doubleTap) }
            }
            .accessibilityLabel(AttachmentViewer.label(of: file))
            .accessibilityAddTraits(.isImage)
    }

    private var magnify: some Gesture {
        MagnifyGesture()
            .onChanged { zoom.magnify(by: $0.magnification) }
            .onEnded { _ in
                if zoom.isZoomed {
                    zoom.settledScale = zoom.scale
                } else {
                    withAnimation(.easeOut(duration: 0.2)) { zoom = Zoom() }
                }
            }
    }

    /// The picture follows the finger while it is zoomed.
    private var move: some Gesture {
        DragGesture()
            .onChanged { zoom.move(by: $0.translation) }
            .onEnded { _ in zoom.settledOffset = zoom.offset }
    }
}
#endif
