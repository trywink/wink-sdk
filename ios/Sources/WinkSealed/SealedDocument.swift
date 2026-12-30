import CoreFoundation
import Foundation
import WinkProtocol

/// The document inside an envelope, read only to compare it with the header
/// (docs/SEALED-FORMAT.md#what-an-envelope-carries).
struct SealedDocument {
    private typealias Object = [String: Any]

    private let fields: Object

    /// Reads a document, which must be a JSON object in UTF-8.
    init(_ bytes: Data) throws {
        let isUTF8 = !bytes.contains(0) && String(data: bytes, encoding: .utf8) != nil
        guard isUTF8, let fields = try? JSONSerialization.jsonObject(with: bytes) as? Object else { throw SealError.badDocument }
        self.fields = fields
    }

    /// Whether it says the same as the header of `envelope`.
    func agrees(with envelope: Envelope) -> Bool {
        switch envelope.kind {
        case .instruction: isInstruction(of: envelope)
        case .receipt: isReceipt(of: envelope)
        case .entry: hasEntries(of: envelope)
        case .presence: isPresence
        }
    }
}

// MARK: - Instruction

extension SealedDocument {
    private func isInstruction(of envelope: Envelope) -> Bool {
        fields["id"] as? String == envelope.id && isAboutTheInstruction(of: envelope) && hasFiles(of: envelope)
    }

    /// Whether it is about the instruction that the header says: the one that a correction or a cancellation refers to, the one
    /// that started a message's conversation, or none.
    private func isAboutTheInstruction(of envelope: Envelope) -> Bool {
        let kind = (fields["kind"] as? String).flatMap(Instruction.Kind.init)
        let field: String? =
            switch kind {
            case .correction, .cancellation: "refersTo"
            case .message: "thread"
            case .instruction, nil: nil
            }
        guard let field else { return envelope.about == nil }
        return envelope.about != nil && fields[field] as? String == envelope.about
    }

    /// Whether its attachments are the header's files, in the same order and of the same sizes.
    private func hasFiles(of envelope: Envelope) -> Bool {
        guard let attachments = (fields["attachments"] ?? [Object]()) as? [Object] else { return false }
        return attachments.elementsEqual(envelope.files) { attachment, entry in
            guard let file = attachment["file"] as? Object, let size = file["size"] as? NSNumber else { return false }
            let hasSameSize = !Self.isBoolean(size) && size == NSNumber(value: entry.size)
            return hasSameSize && file["id"] as? String == entry.id.hexadecimal
        }
    }
}

// MARK: - Receipt

extension SealedDocument {
    private func isReceipt(of envelope: Envelope) -> Bool {
        let state = (fields["state"] as? String).flatMap(Receipt.State.init)
        return fields["id"] as? String == envelope.about && state?.envelopeState == envelope.state
    }
}

extension Receipt.State {
    /// What an envelope says of it in its header: 1 while the instruction goes on, and 2 at its end.
    public var envelopeState: UInt8 { isFinal ? 2 : 1 }
}

// MARK: - Entries of a conversation

extension SealedDocument {
    /// Whether it is one entry or a bundle of them, the first with the identifier of the header and the rest later and later.
    private func hasEntries(of envelope: Envelope) -> Bool {
        let isBundle = fields["entries"] != nil
        let entries = isBundle ? fields["entries"] as? [Object] : [fields]
        guard let entries, entries.first?["id"] as? String == envelope.id else { return false }

        let hasStrayReceipt = isBundle && fields["receipt"] != nil
        guard !hasStrayReceipt, entries.allSatisfy(Self.isEntry) else { return false }

        let ids = entries.compactMap { $0["id"] as? String }
        return zip(ids, ids.dropFirst()).allSatisfy { $0 < $1 }
    }

    /// Whether it has an identifier, and the instruction it is about when it is a step.
    private static func isEntry(_ entry: Object) -> Bool {
        guard isIdentifier(entry["id"]) else { return false }
        let isStep = entry["kind"] as? String == ThreadEntry.Kind.step.rawValue
        return !isStep || isIdentifier(entry["about"])
    }

    private static func isIdentifier(_ value: Any?) -> Bool {
        (value as? String).flatMap(WinkProtocol.time(of:)) != nil
    }
}

// MARK: - Presence

extension SealedDocument {
    private var isPresence: Bool {
        guard let handles = fields["handles"] as? Object, Self.isBoolean(fields["attended"]) else { return false }
        return ["captures", "recordings", "voice"].allSatisfy { Self.isBoolean(handles[$0]) } && presenceTime != nil
    }

    /// When the computer said its presence: an ISO 8601 time in UTC, or nil when it is written in any other way.
    var presenceTime: Date? {
        guard let text = fields["at"] as? String,
            text.wholeMatch(of: /[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z/) != nil,
            let time = WinkProtocol.parseDate(text)
        else {
            return nil
        }
        // Foundation takes 30 February for 2 March.
        let secondsLength = 19
        let isRealDate = ISO8601DateFormatter().string(from: time).prefix(secondsLength) == text.prefix(secondsLength)
        return isRealDate ? time : nil
    }

    /// Whether a value is `true` or `false`, and not a number, which Foundation would also take for one.
    private static func isBoolean(_ value: Any?) -> Bool {
        guard let number = value as? NSNumber else { return false }
        return CFGetTypeID(number) == CFBooleanGetTypeID()
    }
}

extension Data {
    fileprivate var hexadecimal: String { map { String(format: "%02x", $0) }.joined() }
}
