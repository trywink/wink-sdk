import Foundation
import WinkProtocol

/// Something that a conversation shows from the computer.
enum ConversationItem {
    case entry(ThreadEntry)
    /// The end of an instruction, when its reply or its reason came only in the receipt.
    case answer(Receipt)
}

extension ConversationItem {
    /// Puts what the computer said in the order that it is shown.
    ///
    /// Entries go by their identifiers. A receipt goes at its time, after the entries of the same second. A step that was said of
    /// several instructions at once comes as an entry for each, and is shown once.
    static func ordered(entries: [ThreadEntry], receipts: [Receipt]) -> [Self] {
        var answers = unansweredEnds(receipts, entries: entries)[...]
        var items: [Self] = []
        var lastStep: SharedStep?

        for entry in entries.sorted(by: { $0.id < $1.id }) {
            let earlierAnswers = answers.prefix { $0.at < entry.at }
            if !earlierAnswers.isEmpty {
                items += earlierAnswers.map(Self.answer)
                answers = answers.dropFirst(earlierAnswers.count)
                lastStep = nil
            }

            let isTheSameStep = lastStep?.takes(entry) ?? false
            guard !isTheSameStep else { continue }
            lastStep = SharedStep(entry)
            items.append(.entry(entry))
        }
        return items + answers.map(Self.answer)
    }

    /// Returns the ends that say something and that no entry says already, by their times.
    private static func unansweredEnds(_ receipts: [Receipt], entries: [ThreadEntry]) -> [Receipt] {
        let ends = entries.filter { $0.kind == .reply || $0.kind == .reason }
        let answeredIDs = Set(ends.compactMap(\.about))
        return
            receipts
            .filter { $0.state.isFinal && $0.note != nil && !answeredIDs.contains($0.id) }
            .sorted { $0.at < $1.at }
    }
}

/// A step, with the instructions that it has been said of so far.
private struct SharedStep {
    private let text: String
    private let at: Date
    private var instructions: Set<String>

    /// Creates it from an entry, or returns nil when that is not a step.
    init?(_ entry: ThreadEntry) {
        guard entry.kind == .step else { return nil }
        text = entry.text
        at = entry.at
        instructions = Set([entry.about].compactMap { $0 })
    }

    /// Whether an entry is this same step, said of one more instruction.
    mutating func takes(_ entry: ThreadEntry) -> Bool {
        guard entry.kind == .step, entry.text == text, entry.at == at, let instruction = entry.about else { return false }
        return instructions.insert(instruction).inserted
    }
}
