// Checks the vector files of docs/SEALED-FORMAT.md with CryptoKit (macOS 26 or later): keys from seeds, signatures,
// HPKE, bodies, files and pairing. Every envelope and pairing object is read from its bytes, by the document's tables;
// nothing is taken from the JSON's convenience fields (header, cek, padded).
//
// CryptoKit randomizes ML-DSA, Ed25519 and encapsulation, so it verifies and opens; it does not seal again. By itself it
// accepts a signature under a key of small order, so KeyChecks.swift checks a key's Ed25519 half.
//
//   swiftc -O -j4 *.swift -o /tmp/wink-ck && /tmp/wink-ck ../../../docs/vectors/sealed-1
import Foundation

guard CommandLine.arguments.count == 2 else { throw Failure.usage }
var checks = Checks(folder: VectorFolder(url: URL(fileURLWithPath: CommandLine.arguments[1])))
try checks.run()
let version = ProcessInfo.processInfo.operatingSystemVersionString
print("CryptoKit (\(version)): \(checks.passed) of \(checks.passed + checks.failed) checks passed")
exit(checks.failed == 0 ? 0 : 1)
