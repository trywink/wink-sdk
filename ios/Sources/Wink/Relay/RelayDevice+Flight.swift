import Foundation
import WinkProtocol
import WinkSealed

/// What is kept of a send or an edit until it is answered.
@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// An instruction on its way: how it was written, how it travels and its sealed bytes.
    ///
    /// It is on disk, so that after a restart the same bytes go again.
    struct Flight: Codable {
        static let file = "flight.json"

        /// The instruction as the outbox had it.
        let source: Instruction
        /// The instruction as it travels, with where each file is and what opens it.
        var travelled: Instruction
        /// The sealed envelope, once all the files are up.
        var wire: Data?
        /// Whether Wink Cloud surely did not take it, though it was handed.
        var refusedBeforeAdmission: Bool?
        /// Digests of the local originals, by name, before any conversion.
        ///
        /// They never travel with the instruction.
        var sourceHashes: [String: Data]?
        /// What was declared of each new file, by its identifier.
        ///
        /// An edit may also keep files that went before.
        var declarations: [String: Declaration]?
        /// The attachments made again because their upload was refused half way, each once at most.
        var renewedMedia: Set<Int>?
        /// Whether it was sealed again because the bytes that went first are lost.
        ///
        /// If Wink Cloud has the identifier, it is this same one.
        var resealed: Bool?
    }
}

@available(iOS 26, macOS 26, *)
extension RelayDevice.Flight {
    /// Returns whether an earlier attempt may have been accepted.
    ///
    /// - Parameter wasHanded: Whether the identifier was handed to Wink Cloud.
    /// - Returns: False when nothing went, or when what went surely was not taken.
    func mayHaveArrived(wasHanded: Bool) -> Bool {
        (wasHanded || wire != nil) && refusedBeforeAdmission != true
    }

    /// Returns the same instruction with its files still to be uploaded, or nil when it has none or did not come from here.
    static func uploadingAgain(_ source: Instruction, sourceHashes: [String: Data]? = nil) -> Self? {
        guard let attachments = source.attachments, !attachments.isEmpty, attachments.allSatisfy({ $0.file == nil }) else { return nil }
        return Self(source: source, travelled: source, refusedBeforeAdmission: true, sourceHashes: sourceHashes)
    }

    /// Notes that a file is up.
    ///
    /// - Throws: ``SealError/badDocument`` when the instruction has no such attachment.
    mutating func attach(_ file: Instruction.Attachment.File, at index: Int, declaration: RelayDevice.Declaration) throws {
        guard var attachment = source.attachments?[index] else { throw SealError.badDocument }
        attachment.size = attachment.file?.sourceSize ?? attachment.size
        if let sourceSize = file.sourceSize {
            attachment.size = file.transfer == nil ? SealedFile.plainByteCount(ofSealed: file.size) : sourceSize
        }
        attachment.file = file
        travelled.attachments?[index] = attachment
        declarations = declarations ?? [:]
        declarations?[file.id] = declaration
    }

    /// Checks that the message and its files are within the limits in force.
    ///
    /// The files of each type count together, with the message.
    ///
    /// - Throws: The refusal that Wink Cloud would give.
    func checkLimits(envelopeByteCount: Int) throws {
        let attachments = travelled.attachments ?? []
        if attachments.isEmpty, envelopeByteCount > SessionPolicy.display.textWireBytes {
            throw RelayFailure(status: 413, code: Refusal.Code.messageTooLarge)
        }
        var totals: [WinkMedia.Kind: Int] = [:]
        for attachment in attachments {
            guard let file = attachment.file else { throw WinkMedia.invalid }
            let kind = try WinkMedia.Kind(name: attachment.name, contentType: attachment.contentType)
            let total = totals[kind] ?? envelopeByteCount
            let hasContent = SealedFile.plainByteCount(ofSealed: file.size) > 0
            guard hasContent, file.size <= kind.maxBytes - total else { throw WinkMedia.tooLarge }
            try declarations?[file.id]?.validate(for: kind, sealedBytes: file.size)
            totals[kind] = total + file.size
        }
    }
}

// MARK: - The answer that ends it

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// An answer that ends a send.
    ///
    /// It takes the place of the flight on disk until the courier has written down how the send went, so that a restart finds the answer
    /// even if the instruction has changed.
    enum FinalAnswer: Codable {
        case tooOld(TimeInterval?)
        case gone
        case media(Refusal.MediaError)

        init(_ outcome: Outcome) {
            if case .refused(let refusal) = outcome, refusal.reason == .idTooOld {
                self = .tooOld(refusal.resendOffset)
            } else {
                self = .gone
            }
        }

        var outcome: Outcome {
            switch self {
            case .gone:
                return .gone
            case .media(let error):
                return .refused(error.refusal)
            case .tooOld(let clockOffset):
                var refusal = Refusal(.idTooOld, code: "id_too_old")
                refusal.resendOffset = clockOffset
                return .refused(refusal)
            }
        }

        func save(to file: URL) throws {
            try JSONEncoder().encode(self).write(to: file, options: .winkAtomic)
        }

        /// Reads the answer that a file has, or nil when it has none.
        init?(contentsOf file: URL) {
            guard let data = try? Data(contentsOf: file), let answer = try? JSONDecoder().decode(Self.self, from: data) else { return nil }
            self = answer
        }
    }
}

// MARK: - Its folder

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    private static let sendMark = "-post-"
    private static let editMark = "-edit-"

    /// Returns the folder of what is kept of a send or an edit.
    nonisolated func flightFolder(of id: String, isEdit: Bool) -> URL {
        folder.appendingPathComponent(diagnosticID + (isEdit ? Self.editMark : Self.sendMark) + id)
    }

    /// Whether the folder of the pairing is one, and not a link to another.
    private nonisolated var hasOwnFolder: Bool {
        let attributes = try? FileManager.default.attributesOfItem(atPath: folder.path)
        return attributes?[.type] as? FileAttributeType == .typeDirectory
    }

    nonisolated func release(_ id: String) {
        guard hasOwnFolder, WinkProtocol.isValidID(id) else { return }
        for isEdit in [false, true] { try? FileManager.default.removeItem(at: flightFolder(of: id, isEdit: isEdit)) }
    }

    nonisolated func sweepFlights(keeping ids: Set<String>) {
        guard hasOwnFolder else { return }
        for name in (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] {
            guard let (kid, id) = Self.owner(ofFolderNamed: name), kid != diagnosticID || !ids.contains(id) else { continue }
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
    }

    /// Returns which device a folder is of, and of which instruction, or nil when it is not one of these.
    private static func owner(ofFolderNamed name: String) -> (kid: String, id: String)? {
        let kidLength = 2 * ByteCount.identifier
        let kid = String(name.prefix(kidLength))
        let rest = name.dropFirst(kidLength)
        let bytes = try? Data(relayHex: kid)
        guard bytes != nil, let mark = [sendMark, editMark].first(where: rest.hasPrefix) else { return nil }
        let id = String(rest.dropFirst(mark.count))
        return WinkProtocol.isValidID(id) ? (kid, id) : nil
    }

    func forgetFinalAnswer(to id: String) {
        let flight = flightFolder(of: id, isEdit: false)
        guard FinalAnswer(contentsOf: flight.appendingPathComponent(Flight.file)) != nil else { return }
        try? FileManager.default.removeItem(at: flight)
    }

    /// Gives the files that are already up to the same instruction under another identifier.
    func moved(_ old: String, to instruction: Instruction) {
        guard WinkProtocol.isValidID(old), WinkProtocol.isValidID(instruction.id) else { return }
        let previousFolder = flightFolder(of: old, isEdit: false)
        defer { try? FileManager.default.removeItem(at: previousFolder) }
        state.handed[old] = nil
        guard let data = try? Data(contentsOf: previousFolder.appendingPathComponent(Flight.file)),
            let previous = try? JSONDecoder().decode(Flight.self, from: data), previous.refusedBeforeAdmission == true,
            let attachments = previous.travelled.attachments, !attachments.isEmpty, attachments.allSatisfy({ $0.file != nil }),
            previous.source.attachments == instruction.attachments
        else { return }
        var next = Flight(source: instruction, travelled: instruction)
        next.travelled.attachments = attachments
        next.declarations = previous.declarations
        next.sourceHashes = previous.sourceHashes

        let nextFolder = flightFolder(of: instruction.id, isEdit: false)
        do {
            try FileManager.default.createDirectory(at: nextFolder, withIntermediateDirectories: true)
            try JSONEncoder().encode(next).write(to: nextFolder.appendingPathComponent(Flight.file), options: .winkAtomic)
        } catch {
            // They are uploaded again.
        }
    }
}
