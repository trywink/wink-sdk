import Foundation

/// How the files of the record are protected: they can be read after the first unlock that follows a restart, so what waits can go while
/// the device is locked.
enum QueueProtection {
    static var attributes: [FileAttributeKey: Any] {
        #if os(iOS)
        [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
        #else
        [:]
        #endif
    }

    /// Copies a file into the record with that protection, or leaves no copy.
    static func copy(_ source: URL, to target: URL) throws {
        let fileManager = FileManager.default
        try fileManager.copyItem(at: source, to: target)
        #if os(iOS)
        // The copy may have inherited another protection from the source.
        do {
            try fileManager.setAttributes(attributes, ofItemAtPath: target.path)
        } catch {
            try? fileManager.removeItem(at: target)
            throw error
        }
        #endif
    }
}

extension Data.WritingOptions {
    /// Writes the whole file or nothing, with the protection of the record.
    static var winkAtomic: Self {
        #if os(iOS)
        [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
        #else
        .atomic
        #endif
    }
}
