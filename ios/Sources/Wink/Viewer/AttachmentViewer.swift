#if os(iOS)
import SwiftUI

/// The files of a task over the whole screen, one at a time.
struct AttachmentViewer: View {
    let file: URL
    var others: [URL] = []
    let insets: UIEdgeInsets
    let close: () -> Void
    @State private var selectedFile: URL?

    var body: some View {
        let files = [file] + others
        let current = selectedFile.flatMap { files.contains($0) ? $0 : nil } ?? file
        // With an identity for each file, the playback, the zoom and the position of one do not pass to the next.
        AttachmentPage(file: current, insets: insets, close: close)
            .id(current)
            .overlay(alignment: .topLeading) {
                if files.count > 1 { tabs(files, current: current) }
            }
            .accessibilityAddTraits(.isModal)
            .accessibilityAction(.escape, close)
    }

    private func tabs(_ files: [URL], current: URL) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(Array(files.enumerated()), id: \.element) { index, file in
                    let isCurrent = file == current
                    Button {
                        selectedFile = file
                    } label: {
                        Text(Self.label(of: file) + (files.count > 1 ? " \(index + 1)" : ""))
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 12)
                            .frame(minHeight: 44)
                            .background(.white.opacity(isCurrent ? 0.28 : 0.08), in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(isCurrent ? .isSelected : [])
                    .accessibilityValue(Text(verbatim: "\(index + 1) / \(files.count)"))
                }
            }
        }
        .frame(height: 44)
        .padding(.leading, max(16, insets.left + 8))
        .padding(.trailing, max(16, insets.right + 8) + 52)
        .padding(.top, insets.top + 12)
    }
}

// MARK: - The files of a task

extension AttachmentViewer {
    /// What a file is, in the order in which they show.
    enum Kind: CaseIterable {
        case video, image, audio

        init?(_ file: URL) {
            switch file.pathExtension.lowercased() {
            case "mp4", "mov": self = .video
            case "png", "jpg", "jpeg", "heic", "webp": self = .image
            case "m4a", "wav", "aac": self = .audio
            default: return nil
            }
        }
    }

    static func label(of file: URL) -> String {
        switch Kind(file) {
        case .video: L("Video")
        case .image: L("Capture")
        case .audio: L("Voice note")
        case nil: L("View")
        }
    }

    /// Returns the files of a task or of a message that are on this device and can be seen.
    @MainActor static func files(of item: QueueItem) -> [URL] {
        let folder = Wink.outbox.appendingPathComponent(item.id)
        let names = (item.instruction.attachments ?? []).map(\.name)
        let files = names.filter(isFileName).map { folder.appendingPathComponent($0) }
        var seen: Set<URL> = []
        return Kind.allCases.flatMap { kind in
            files.filter { Kind($0) == kind && seen.insert($0).inserted && FileManager.default.fileExists(atPath: $0.path) }
        }
    }

    @MainActor static func file(of item: QueueItem) -> URL? { files(of: item).first }

    /// Returns whether a name is that of a file, and not a path to another folder.
    private static func isFileName(_ name: String) -> Bool {
        !name.isEmpty && name == (name as NSString).lastPathComponent
    }
}
#endif
