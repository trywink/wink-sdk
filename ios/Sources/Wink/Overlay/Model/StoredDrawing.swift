#if os(iOS)
import Foundation

/// A local draft never enters the delivery queue until the person presses Send.
@MainActor
struct StoredDrawing: Identifiable {
    let id: UUID
    let card: SavedCard

    init(id: UUID = UUID(), card: SavedCard) {
        self.id = id
        self.card = card
    }

    private static var file: URL { Wink.folder.appendingPathComponent(Courier.drawingsFile) }

    static func loadAll() -> [StoredDrawing] {
        guard let data = try? Data(contentsOf: file),
            let entries = try? JSONDecoder().decode([Draft].self, from: data)
        else { return [] }
        return entries.compactMap { draft in
            guard let id = draft.savedID else { return nil }
            let first = draft.attachmentFile
            let files = [first].compactMap { $0 } + draft.additionalAttachmentFiles
            let note = VoiceNote.file(inFolder: draft.note)
            guard !files.isEmpty || note != nil || !draft.text.isEmpty else { return nil }
            let details = draft.view.map { AttachmentDetails(recording: draft.recording, view: $0) }
            let answer = draft.answering.flatMap { key in Wink.items().first(where: { $0.id == key }) }
            let media = CardMedia(files: files, details: first == nil ? nil : details)
            let card = SavedCard(
                text: draft.text,
                answeredItem: answer,
                conversationID: draft.conversationID,
                media: media,
                note: note
            )
            return StoredDrawing(id: id, card: card)
        }
    }

    static func save(_ cards: [StoredDrawing]) throws {
        if cards.isEmpty {
            if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
            return
        }
        let entries = cards.map { item in
            let card = item.card
            let media = card.media
            return Draft(
                text: card.text,
                attachment: media.files.first?.lastPathComponent,
                recording: media.details?.recording,
                view: media.details?.view,
                answering: card.answeredItem?.id,
                note: card.note?.deletingLastPathComponent().lastPathComponent,
                additionalAttachments: media.files.dropFirst().map(\.lastPathComponent),
                savedID: item.id,
                conversationID: card.conversationID
            )
        }
        try FileManager.default.createDirectory(at: Wink.folder, withIntermediateDirectories: true)
        try JSONEncoder().encode(entries).write(to: file, options: .atomic)
    }

    static func clear() {
        try? save([])
    }
}
#endif
