import Foundation
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

struct TransferSizeTests {
    @Test func persistedUploadPreservesNegotiatedMarker() throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        var file = Instruction.Attachment.File(id: "id", key: "key", sha256: "digest", size: 32)
        file.transfer = "wnkt1"
        let declaration = try RelayDevice.Declaration(bytes: 16, mediaType: .screenshot, durationMs: nil)
        let upload = RelayDevice.Upload(file: file, tags: ["etag"], partSize: 5_242_880, declaration: declaration)
        let restored = try JSONDecoder().decode(RelayDevice.Upload.self, from: JSONEncoder().encode(upload))
        #expect(restored.file.transfer == "wnkt1")
        #expect(restored.tags == ["etag"])
        var instruction = Instruction(text: "media", attachments: [.init(name: "image.png", contentType: "image/png", size: 200)])
        instruction.attachments?[0].file = restored.file
        #expect(RelayDevice.canOpenFiles(of: instruction, supportsTransfer: true))
        #expect(!RelayDevice.canOpenFiles(of: instruction, supportsTransfer: false))
        instruction.attachments?[0].file?.transfer = "future"
        #expect(!RelayDevice.canOpenFiles(of: instruction, supportsTransfer: true))
        instruction.attachments?[0].file?.transfer = nil
        #expect(RelayDevice.canOpenFiles(of: instruction, supportsTransfer: false))
    }

    @Test func sealedSizeRecoversPlainLengthAtChunkBoundaries() {
        guard #available(macOS 26, iOS 26, *) else { return }
        for size in [0, 1, 1_048_575, 1_048_576, 1_048_577, 2_097_152, 199_000_000] {
            #expect(SealedFile.plainByteCount(ofSealed: SealedFile.sealedByteCount(ofPlain: size)) == size)
        }
    }
}
