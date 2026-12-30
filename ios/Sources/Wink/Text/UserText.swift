/// The limits of what the user writes.
///
/// Neither a draft nor what the agent says is ever cut.
enum UserText {
    /// The most characters of a message.
    static var limit: Int { SessionPolicy.display.textCharacters }

    /// The most bytes of a message.
    static var byteLimit: Int { SessionPolicy.display.textBytes }

    static func remaining(_ text: String) -> Int { limit - text.count }

    static func accepts(_ text: String) -> Bool { text.utf8.count <= byteLimit && remaining(text) >= 0 }

    /// Returns what is left of the limit that is closer, and whether it is that of bytes.
    ///
    /// Over both limits, it is that of characters.
    static func balance(_ text: String) -> (left: Int, bytes: Bool) {
        let characters = remaining(text)
        let bytes = byteLimit - text.utf8.count
        let isShortOfBytes = characters >= 0 && bytes < characters
        return isShortOfBytes ? (bytes, true) : (characters, false)
    }
}
