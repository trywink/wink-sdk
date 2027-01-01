import CryptoKit
import Foundation
import Synchronization
import WinkProtocol
import WinkSealed

struct Failure: Error { let line: Int }
func check(_ value: Bool, _ line: Int = #line) throws {
    if !value { throw Failure(line: line) }
}
@main struct Probe {
    @MainActor static func main() async {
        do { try await network() } catch {
            print("FAIL", error)
            exit(1)
        }
    }
}
