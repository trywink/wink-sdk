import Foundation
import Testing

@testable import WinkProtocol

struct ThreadEntryTests {
    @Test func aQuestionHasItsOptions() throws {
        let question = try decode(
            ThreadEntry.self,
            """
            {
                "id": "20261206T193512Z-a1b2", "thread": "20261206T193320Z-9443", "at": "2026-12-06T19:35:12Z", "by": "My agent",
                "kind": "question", "text": "¿Qué significa «auto»?", "options": ["Solo la primera vez", "Siempre"],
                "multiple": false, "later": 1
            }
            """
        )
        #expect(question.kind == .question)
        #expect(question.by == "My agent" && question.thread == "20261206T193320Z-9443")
        #expect(question.options == ["Solo la primera vez", "Siempre"])
        #expect(question.multiple == false && question.header == nil)
    }

    @Test func aStepSurvivesTheTrip() throws {
        let step = ThreadEntry(thread: "20261206T193320Z-9443", by: "A", kind: .step, text: "Reading Bar.swift")
        let read = try decode(ThreadEntry.self, encode(step))
        #expect(read.kind == .step && read.text == step.text && read.options == nil)
        #expect(WinkProtocol.isValidID(read.id))
    }
}
