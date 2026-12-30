import Testing

@testable import Wink

/// The app has one Wink: one outbox, one courier, one draft and one overlay.
///
/// The suites that use it take turns, while the rest run beside them.
struct SharesWink: SuiteTrait, TestScoping {
    func provideScope(for test: Test, testCase: Test.Case?, performing function: @Sendable () async throws -> Void) async throws {
        await Turn.shared.take()
        #if targetEnvironment(macCatalyst)
        // In a simulator it is on by itself.
        await Startup.prepare()
        #endif
        do { try await function() } catch {
            await Turn.shared.leave()
            throw error
        }
        await Turn.shared.leave()
    }

    private actor Turn {
        static let shared = Turn()
        private var taken = false
        private var waiting: [CheckedContinuation<Void, Never>] = []

        func take() async {
            guard taken else {
                taken = true
                return
            }
            await withCheckedContinuation { waiting.append($0) }
        }

        func leave() {
            if waiting.isEmpty { taken = false } else { waiting.removeFirst().resume() }
        }
    }
}

extension Trait where Self == SharesWink {
    static var sharesWink: Self { Self() }
}
