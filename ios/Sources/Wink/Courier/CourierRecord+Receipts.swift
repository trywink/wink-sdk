import Foundation
import WinkProtocol

// MARK: - The text of a receipt

extension CourierRecord {
    /// Writes the text of a receipt, unless it is already there, and dates it as the receipt.
    ///
    /// The queue counts from that date how long ago it was.
    ///
    /// - Returns: Whether it is there.
    func write(note: String, of id: String, in section: Section, at date: Date) -> Bool {
        let note = Data(note.utf8)
        guard data(of: id, in: section) != note else { return true }
        guard write(note, of: id, in: section) else { return false }
        try? FileManager.default.setAttributes([.modificationDate: date], ofItemAtPath: file(id, in: section).path)
        return true
    }

    /// Returns the text of a receipt: the step, the reply or the reason.
    func note(of id: String, in section: Section) -> String {
        let note = try? String(contentsOf: file(id, in: section), encoding: .utf8)
        return (note ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

// MARK: - What goes beside the text

/// The title of a reply and the code of a reason are attributes of the receipt's file, so they go when the file does.
extension CourierRecord {
    private static let titleAttribute = "dev.trywink.title"
    private static let reasonAttribute = "dev.trywink.reason"
    private static let cancellationAttribute = "dev.trywink.cancelled"
    private static let maximumTitleByteCount = 256
    private static let maximumReasonByteCount = 2048

    /// Returns the title of an instruction that is done.
    func title(of id: String) -> String? {
        guard WinkProtocol.isValidID(id) else { return nil }
        let title = file(id, in: .done).attribute(Self.titleAttribute, maximumByteCount: Self.maximumTitleByteCount)
        guard let title else { return nil }
        return Receipt.displayTitle(String(data: title, encoding: .utf8))
    }

    /// Writes the title of an instruction that is done, or takes the one it had.
    func write(title: String?, of id: String) {
        let title = Receipt.displayTitle(title).map { Data($0.utf8) }
        file(id, in: .done).setAttribute(Self.titleAttribute, to: title)
    }

    /// Returns the code of why an instruction failed and its detail, when the computer gave a code.
    ///
    /// Its words are chosen when it is shown.
    func reason(of id: String) -> (code: String, detail: String?)? {
        let reason = file(id, in: .failed).attribute(Self.reasonAttribute, maximumByteCount: Self.maximumReasonByteCount)
        guard let reason else { return nil }
        let parts = String(decoding: reason, as: UTF8.self).split(separator: "\n", maxSplits: 1).map(String.init)
        guard let code = parts.first else { return nil }
        return (code, parts.dropFirst().first)
    }

    /// Only the exact receipt code authorizes resuming.
    ///
    /// Legacy display strings can contain line breaks.
    func wasCancelled(_ id: String) -> Bool {
        guard WinkProtocol.isValidID(id) else { return false }
        return file(id, in: .failed).attribute(Self.cancellationAttribute, maximumByteCount: 1) == Data([1])
    }

    /// Writes the code and the detail of the reason of an instruction that failed.
    func write(reasonOf receipt: Receipt) {
        let url = file(receipt.id, in: .failed)
        url.setAttribute(Self.cancellationAttribute, to: receipt.code == "cancelled" ? Data([1]) : nil)
        let code = receipt.code ?? ""
        guard !code.isEmpty, !code.contains("\n"), !code.contains("\r") else {
            url.setAttribute(Self.reasonAttribute, to: nil)
            return
        }
        let full = Data([code, receipt.detail].compactMap { $0 }.joined(separator: "\n").utf8)
        let reason = full.count <= Self.maximumReasonByteCount ? full : Data(code.utf8)
        let fits = !reason.isEmpty && reason.count <= Self.maximumReasonByteCount
        file(receipt.id, in: .failed).setAttribute(Self.reasonAttribute, to: fits ? reason : nil)
    }
}

extension URL {
    /// Returns an extended attribute of the file, or nil when it has none or it is longer than that.
    fileprivate func attribute(_ name: String, maximumByteCount: Int) -> Data? {
        var value = Data(count: maximumByteCount)
        let byteCount = value.withUnsafeMutableBytes { getxattr(path, name, $0.baseAddress, $0.count, 0, XATTR_NOFOLLOW) }
        return byteCount > 0 ? value.prefix(byteCount) : nil
    }

    /// Writes an extended attribute of the file, or removes it.
    fileprivate func setAttribute(_ name: String, to value: Data?) {
        if let value {
            _ = value.withUnsafeBytes { setxattr(path, name, $0.baseAddress, $0.count, 0, XATTR_NOFOLLOW) }
        } else {
            _ = removexattr(path, name, XATTR_NOFOLLOW)
        }
    }
}
