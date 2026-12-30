import Foundation
import Testing
import WinkProtocol

@testable import Wink

/// The order that a conversation is shown in, with the examples that the web reads too (docs/vectors/sealed-1/readers.json).
struct ConversationItemTests {
    private struct Examples: Decodable {
        struct Conversation: Decodable {
            let name: String
            let entries: [ThreadEntry]
            let receipts: [Receipt]
            /// The identifiers of what is shown, with `answer:` before the one of a receipt.
            let drawn: [String]
        }

        let conversations: [Conversation]

        static func read() throws -> Examples {
            let package = URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent()
                .deletingLastPathComponent()
                .deletingLastPathComponent()
                .deletingLastPathComponent()
            let file = package.appendingPathComponent("docs/vectors/sealed-1/readers.json")
            return try WinkProtocol.decoder().decode(Examples.self, from: Data(contentsOf: file))
        }
    }

    @Test func theOrderIsTheOneOfTheExamples() throws {
        let conversations = try Examples.read().conversations
        #expect(!conversations.isEmpty)
        for conversation in conversations {
            let items = ConversationItem.ordered(entries: conversation.entries, receipts: conversation.receipts)
            let drawn = items.map { item in
                switch item {
                case .entry(let entry): entry.id
                case .answer(let receipt): "answer:" + receipt.id
                }
            }
            #expect(drawn == conversation.drawn, "\(conversation.name)")
        }
    }
}
