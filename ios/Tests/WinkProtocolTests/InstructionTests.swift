import Foundation
import Testing

@testable import WinkProtocol

struct InstructionTests {
    @Test func itSurvivesTheTripAndIgnoresUnknownFields() throws {
        let instruction = Instruction(
            text: "Give the badge more room",
            attachments: [.init(name: "capture.png", contentType: "image/png", size: 10)],
            app: .init(bundleId: "com.example.app", version: "1.0", build: "42")
        )
        let data = try WinkProtocol.encoder().encode(instruction)
        var json = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(json["protocol"] as? String == "wink/1")

        json["future"] = ["anything": true]
        let read = try WinkProtocol.decoder().decode(Instruction.self, from: JSONSerialization.data(withJSONObject: json))
        #expect(read.text == instruction.text)
        #expect(read.attachments == instruction.attachments)
        #expect(read.effectiveKind == .instruction)
    }

    @Test func datesMayHaveFractionsOfASecond() throws {
        let instruction = try decode(
            Instruction.self,
            #"{"protocol":"wink/1","id":"20261204T115839Z-3f2a","createdAt":"2026-12-04T11:58:39.123Z","text":"x"}"#
        )
        #expect(abs(instruction.createdAt.timeIntervalSince1970 - 1_796_385_519.123) < 0.01)
    }

    @Test func aMessageNamesItsConversationAndWhatItAnswers() throws {
        let message = try decode(
            Instruction.self,
            """
            {
                "protocol": "wink/1", "id": "20261206T193601Z-77aa", "createdAt": "2026-12-06T19:36:01Z", "kind": "message",
                "text": "Always", "thread": "20261206T193320Z-9443", "answers": "20261206T193512Z-a1b2", "option": 1, "future": true
            }
            """
        )
        #expect(message.effectiveKind == .message)
        #expect(message.thread == "20261206T193320Z-9443")
        #expect(message.answers == "20261206T193512Z-a1b2")
        #expect(message.option == 1)
        #expect(try decode(Instruction.self, encode(message)) == message)
    }

    @Test func aTaskHasNothingOfAConversation() throws {
        let task = try decode(
            Instruction.self,
            #"{"protocol":"wink/1","id":"20261204T115839Z-3f2a","createdAt":"2026-12-04T11:58:39Z","text":"x"}"#
        )
        #expect(task.effectiveKind == .instruction)
        #expect(task.thread == nil && task.answers == nil && task.option == nil)
        #expect(try !encode(task).contains("thread"))
    }

    @Test func aRetryAndAReplyNameTheEarlierInstruction() throws {
        let instruction = Instruction(text: "By month", retryOf: "20261204T115839Z-3f2a", inReplyTo: "20261204T115840Z-a1b2")
        let read = try decode(Instruction.self, encode(instruction))
        #expect(read.retryOf == "20261204T115839Z-3f2a")
        #expect(read.inReplyTo == "20261204T115840Z-a1b2")
    }

    /// The computer reads a task and writes it again, and the area that the person marked must survive that.
    @Test func theAreaOfACaptureSurvivesTheTrip() throws {
        let area = #"{"x":10,"y":20,"width":130,"height":240}"#
        func task(area: String) -> String {
            """
            {
                "protocol": "wink/1", "id": "20261222T120000Z-3f2a", "createdAt": "2026-12-22T12:00:00Z", "text": "here",
                "view": {
                    "width": 402, "height": 874, "scale": 2, "scrollX": 0, "scrollY": 120, "colorScheme": "dark",
                    "url": "https://app.example/", "zone": \(area)
                }
            }
            """
        }
        var instruction = try decode(Instruction.self, task(area: area))
        #expect(instruction.view?.zone == .init(x: 10, y: 20, width: 130, height: 240))
        #expect(try decode(Instruction.self, encode(instruction)).view == instruction.view)

        for unreadable in [#"{"x":"10","y":20,"width":130,"height":240}"#, #"{"x":10,"y":20,"width":130}"#, "7", "null"] {
            let view = try decode(Instruction.self, task(area: unreadable)).view
            #expect(view?.zone == nil && view?.width == 402 && view?.url == "https://app.example/", "\(unreadable)")
        }

        instruction.view?.zone = nil
        #expect(try !encode(instruction).contains("zone"))
    }
}

// MARK: - Attachments

struct AttachmentTests {
    private typealias File = Instruction.Attachment.File

    @Test func theNameOfAFileSaysItsContentType() {
        #expect(Instruction.Attachment.contentType(forName: "a.PNG") == "image/png")
        #expect(Instruction.Attachment.contentType(forName: "a.mp4") == "video/mp4")
    }

    @Test func aSealedFileSaysHowToOpenIt() throws {
        let key = String(repeating: "ab", count: 32)
        let sha256 = String(repeating: "cd", count: 32)
        let attachment = try decode(
            Instruction.Attachment.self,
            """
            {
                "name": "capture.heic", "contentType": "image/heic", "size": 1000,
                "file": { "id": "00112233445566778899aabbccddeeff", "key": "\(key)", "sha256": "\(sha256)", "size": 1016 }
            }
            """
        )
        #expect(attachment.file == .init(id: "00112233445566778899aabbccddeeff", key: key, sha256: sha256, size: 1016))
        #expect(try decode(Instruction.Attachment.self, encode(attachment)) == attachment)
        #expect(try !encode(Instruction.Attachment(name: "a.png", contentType: "image/png")).contains("file"))
    }

    /// How a video was converted is only to show it, so what cannot be read of it never keeps the file from opening.
    @Test func howAVideoWasConvertedIsOptional() throws {
        var file = File(id: "id", key: "key", sha256: "hash", size: 30)
        #expect(try !encode(file).contains("videoTransfer"))
        #expect(try decode(File.self, encode(file)) == file)

        file.videoTransfer = .init(codec: .h264, hevcFailure: .encoding)
        let json = try encode(file)
        #expect(try decode(File.self, json) == file)
        let fields = try #require(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        #expect(fields["videoTransfer"] as? [String: String] == ["codec": "h264", "hevcFailure": "encoding"])

        for value in ["h264", "encoding"] {
            let read = try decode(File.self, json.replacingOccurrences(of: value, with: "future"))
            #expect(read.videoTransfer == nil)
            #expect(read.id == file.id && read.size == file.size)
        }
        #expect(throws: DecodingError.self) { try decode(File.self, "{}") }
    }
}
