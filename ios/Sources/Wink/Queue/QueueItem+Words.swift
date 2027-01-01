#if os(iOS)
import Foundation
import WinkProtocol

// MARK: - What it carries

extension QueueItem {
    /// The most telling of the files of an instruction.
    enum Media: Equatable {
        case video
        /// A picture, with the name of its file.
        case capture(String)
        /// A voice note, with the name of its file.
        case voice(String)
        case text
    }

    private static let pictureExtensions: Set = ["png", "jpg", "jpeg", "heic"]

    var media: Media {
        if firstFile(withExtensionIn: URL.movieExtensions) != nil || instruction.recording != nil { return .video }
        if let picture = firstFile(withExtensionIn: Self.pictureExtensions) { return .capture(picture) }
        if let note = voiceNote { return .voice(note.name) }
        return .text
    }

    private func firstFile(withExtensionIn extensions: Set<String>) -> String? {
        (instruction.attachments ?? []).map(\.name).first { extensions.contains(($0 as NSString).pathExtension.lowercased()) }
    }

    private var voiceNote: Instruction.Attachment? { instruction.attachments?.first(where: \.isVoiceNote) }
    private var hasVoiceNote: Bool { voiceNote != nil }
}

extension URL {
    static let movieExtensions: Set = ["mp4", "mov", "webm"]

    var isMovie: Bool { Self.movieExtensions.contains(pathExtension.lowercased()) }
}

// MARK: - How it is called

@MainActor
extension QueueItem {
    /// What it is: «Capture», «Video 0:12», «Voice note 0:07», «Text», «Correction» or «Cancellation».
    var kindLabel: String {
        switch instruction.effectiveKind {
        case .correction: L("Correction")
        case .cancellation: L("Cancellation")
        case .instruction, .message: mediaLabel
        }
    }

    private var mediaLabel: String {
        switch media {
        case .video:
            guard let duration = instruction.recording?.duration,
                Int(exactly: duration.rounded(.down)) != nil
            else { return L("Video") }
            return L("Video \(clock(duration))")
        case .capture:
            return hasVoiceNote ? L("Capture and voice note") : L("Capture")
        case .voice(let name):
            let duration = Thumbnails.duration(ofNote: Wink.outbox.appendingPathComponent(id).appendingPathComponent(name))
            return duration.map { L("Voice note \(clock($0))") } ?? L("Voice note")
        case .text:
            return L("Text")
        }
    }

    /// The title of its row: the short one that the agent gave it when it was done, or all that the user wrote.
    var inboxTitle: String {
        if isDone, let title = Wink.courier.record.title(of: id) { return title }
        let text = instruction.text.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? kindLabel : text
    }

    /// The first line that says something, or what it is when it has no words.
    var title: String {
        let lines = instruction.text.split(whereSeparator: \.isNewline).lazy.map { $0.trimmingCharacters(in: .whitespaces) }
        return lines.first { !$0.isEmpty } ?? kindLabel
    }

    /// What is being done to deliver it, if anything is.
    var deliveryText: String? {
        switch activity {
        case .sending: L("Sending")
        case .awaitingHost: L("Queued in Wink Cloud")
        case nil: nil
        }
    }
}

// MARK: - Times

/// Returns a duration as a clock: «0:07», «1:12».
func clock(_ seconds: TimeInterval) -> String {
    let wholeSeconds = max(0, Int(seconds.rounded(.down)))
    return String(format: "%lld:%02lld", wholeSeconds / 60, wholeSeconds % 60)
}

/// Returns how long ago something was: «just now», «5 min ago», «3 hr ago».
func ago(_ date: Date, now: Date = Date()) -> String {
    let minutes = Int(now.timeIntervalSince(date) / 60)
    guard minutes >= 1 else { return L("just now") }
    let format = Duration.UnitsFormatStyle.units(allowed: [.days, .hours, .minutes], width: .abbreviated, maximumUnitCount: 1)
    let span = Duration.seconds(minutes * 60).formatted(format.locale(Wink.locale))
    return L("\(span) ago")
}
#endif
