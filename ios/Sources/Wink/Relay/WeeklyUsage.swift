import Foundation

/// How much of the week's quota is spent (docs/PROTOCOL.md#how-many-messages).
struct WeeklyUsage: Codable, Equatable, Sendable {
    /// The messages with attachments, and how many the plan gives.
    let media: Int
    let mediaLimit: Int
    /// The messages of text alone, and how many the plan gives.
    let messages: Int
    let limit: Int
    /// When the week ends.
    let resetAt: Date

    /// Reads an answer, or fails when it lacks something or says what cannot be.
    init?(_ answer: RelayAnswer.Usage) {
        let spent = 0...Int(Int32.max)
        let given = 1...Int(Int32.max)
        guard let media = answer.media, spent.contains(media), let mediaLimit = answer.mediaLimit, given.contains(mediaLimit),
            let messages = answer.messages, spent.contains(messages), let limit = answer.limit, given.contains(limit),
            let resetAt = answer.resetAt
        else { return nil }
        self.media = media
        self.mediaLimit = mediaLimit
        self.messages = messages
        self.limit = limit
        self.resetAt = resetAt
    }
}

// MARK: - What is left

extension WeeklyUsage {
    private static let week: TimeInterval = 7 * 24 * 3600
    /// What counts as little, in percent.
    private static let lowPercent = 20

    /// The messages with attachments that are left.
    ///
    /// A plan that now gives fewer may have been passed already, and that takes nothing from the messages of text.
    var mediaRemaining: Int { max(0, mediaLimit - media) }
    /// The messages of text alone that are left.
    var textRemaining: Int { max(0, limit - messages) }

    /// What is left, as it is read: whole, and never zero while something is left.
    var remainingPercent: String {
        let hasSomeLeft = mediaRemaining + textRemaining > 0
        return hasSomeLeft && percent == 0 ? "<1%" : "\(percent)%"
    }

    /// Whether little is left, by the number that is read.
    var isLow: Bool { percent <= Self.lowPercent }

    private var percent: Int { 100 * (mediaRemaining + textRemaining) / (mediaLimit + limit) }

    /// Whether a date is in its week.
    func isCurrent(at date: Date) -> Bool {
        let remaining = resetAt.timeIntervalSince(date)
        return remaining > 0 && remaining <= Self.week
    }
}
