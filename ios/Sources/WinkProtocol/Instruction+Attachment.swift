import Foundation

extension Instruction {
    /// A file that comes with an instruction: a capture, a recording or a voice note.
    public struct Attachment: Codable, Sendable, Equatable {
        /// Its name, unique within the instruction.
        public var name: String
        /// Its content type, such as `image/png`.
        public var contentType: String
        /// How many bytes the original has.
        public var size: Int?
        /// Where its sealed bytes are and how to open them, or nil until it is sealed.
        public var file: File?

        /// Creates the description of a file.
        public init(name: String, contentType: String, size: Int? = nil, file: File? = nil) {
            self.name = name
            self.contentType = contentType
            self.size = size
            self.file = file
        }

        /// Returns the content type that the extension of a file name stands for.
        public static func contentType(forName name: String) -> String {
            switch (name as NSString).pathExtension.lowercased() {
            case "png": "image/png"
            case "jpg", "jpeg": "image/jpeg"
            case "heic": "image/heic"
            case "mp4": "video/mp4"
            case "mov": "video/quicktime"
            case "m4a": "audio/mp4"
            case "txt": "text/plain"
            case "json": "application/json"
            default: "application/octet-stream"
            }
        }
    }
}

// MARK: - Sealed file

extension Instruction.Attachment {
    /// A sealed file at Wink Cloud: where it is, and how to check it and open it (docs/SEALED-FORMAT.md#attachments).
    public struct File: Codable, Sendable, Equatable {
        /// Its identifier at Wink Cloud, in hexadecimal.
        public var id: String
        /// The AES-256 key it was sealed with, in hexadecimal.
        public var key: String
        /// The SHA-256 of the sealed bytes, in hexadecimal.
        public var sha256: String
        /// How many bytes it has once sealed.
        public var size: Int
        /// How it was packed before it was sealed: `wnkt1` for a packet of Wink Transfer, or nil when it was not.
        public var transfer: String?
        /// How many bytes it had before a smaller encoding, only to show it.
        public var sourceSize: Int?
        /// How a video was converted, only to show it: Wink Cloud never sees it.
        public var videoTransfer: VideoTransfer?

        /// Creates the description of a sealed file.
        public init(id: String, key: String, sha256: String, size: Int) {
            self.id = id
            self.key = key
            self.sha256 = sha256
            self.size = size
        }

        /// Reads a sealed file.
        ///
        /// A ``videoTransfer`` that cannot be read is left out, because it must never keep a file from opening.
        public init(from decoder: any Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            id = try values.decode(String.self, forKey: .id)
            key = try values.decode(String.self, forKey: .key)
            sha256 = try values.decode(String.self, forKey: .sha256)
            size = try values.decode(Int.self, forKey: .size)
            transfer = try values.decodeIfPresent(String.self, forKey: .transfer)
            sourceSize = try values.decodeIfPresent(Int.self, forKey: .sourceSize)
            videoTransfer = try? values.decode(VideoTransfer.self, forKey: .videoTransfer)
        }
    }
}

// MARK: - Video conversion

extension Instruction.Attachment.File {
    /// How a video was made smaller before it was sealed, or why it went as it was.
    public struct VideoTransfer: Codable, Sendable, Equatable {
        /// What a video travels as.
        public enum Codec: String, Codable, Sendable {
            /// Converted to HEVC.
            case hevc
            /// Converted to H.264.
            case h264
            /// As it was recorded.
            case original
        }

        /// Why a video travels as it was recorded.
        public enum OriginalReason: String, Codable, Sendable {
            /// The conversion was not smaller.
            case noSavings
            /// The conversion failed.
            case encoderFailed
            /// The conversion made a video that Wink would not accept.
            case invalidOutput
            /// The computer does not take conversions.
            case incompatible
            /// Wink does not convert videos of this type or size.
            case unsupported
            /// There was no room for the conversion on the device.
            case storage
        }

        /// The step where a conversion failed.
        public enum Stage: String, Codable, Sendable {
            /// Reading the recording.
            case input
            /// Finding its tracks.
            case tracks
            /// Working out its dimensions.
            case dimensions
            /// Decoding its frames.
            case decoding
            /// Encoding them again.
            case encoding
            /// Passing the frames from the decoder to the encoder.
            case pipeline
            /// Checking the result against the recording.
            case validation
            /// Writing the result.
            case output
            /// The device has no such encoder.
            case unavailable
            /// The task was withdrawn meanwhile.
            case cancelled
            /// None of the others.
            case unknown
        }

        /// What the video travels as.
        public let codec: Codec
        /// Why it was not converted, when it travels as it was recorded.
        public let originalReason: OriginalReason?
        /// Where the attempt with HEVC failed.
        public let hevcFailure: Stage?
        /// Where the attempt with H.264 failed.
        public let h264Failure: Stage?

        /// Creates the description of a conversion.
        public init(
            codec: Codec,
            originalReason: OriginalReason? = nil,
            hevcFailure: Stage? = nil,
            h264Failure: Stage? = nil
        ) {
            self.codec = codec
            self.originalReason = originalReason
            self.hevcFailure = hevcFailure
            self.h264Failure = h264Failure
        }
    }
}
