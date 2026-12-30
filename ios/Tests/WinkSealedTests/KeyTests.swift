import Foundation
import XCTest

@testable import WinkSealed

@available(macOS 26, iOS 26, *)
final class KeyTests: XCTestCase {
    func testTheVectorsAreTheOnesThatWereFrozen() throws {
        let checksums = try VectorFile.allCases.map { file in
            let digest = try SealingSuite.digest(file.bytes())
            return digest.map { String(format: "%02x", $0) }.joined() + "  " + file.name
        }
        XCTAssertEqual(try VectorFile.checksums(), checksums)
    }

    func testKeysComeFromTheirSeeds() throws {
        let parties = try Parties()
        for row in try VectorFile.keys.read().rows() {
            let keys = parties[row.text("name")].keys
            XCTAssertEqual(keys.signing, row.bytes("signingPublicKey"))
            XCTAssertEqual(keys.receiving, row.bytes("receivingPublicKey"))
            XCTAssertEqual(keys.kid, row.bytes("kid"))
        }

        let new = try Identity()
        XCTAssertEqual(try Identity(seeds: new.seeds).keys, new.keys)
    }

    func testSignatures() throws {
        let parties = try Parties()
        for row in try VectorFile.primitives.read().rows("signatures") {
            let signer = parties[row.text("signer")].keys
            let signingKey = row["signingPublicKey"] == nil ? signer.signing : row.bytes("signingPublicKey")
            let keys = try? PublicKeys(signing: signingKey, receiving: signer.receiving)
            let label = row["labelHex"] == nil ? Data(row.text("label").utf8) : row.bytes("label")
            let signed = row.bytes("data")

            let isValid = keys?.isValidSignature(row.bytes("signature"), for: signed, label: label) ?? false
            XCTAssertEqual(isValid, row["valid"] as! Bool, row.text("name"))
            if row["message"] != nil {
                XCTAssertEqual(CompositeSignature.message(for: signed, label: label), row.bytes("message"))
            }
        }
    }

    func testEncryptionToAKey() throws {
        let parties = try Parties()
        let vectors = try VectorFile.primitives.read()
        for row in vectors.rows("hpke") + vectors.rows("hpkeRefusals") {
            let wrapped = row.bytes("enc") + row.bytes("ct")
            let plain = try? parties[row.text("recipient")].unwrap(wrapped, info: row.bytes("info"), aad: row.bytes("aad"))
            let isValid = row["valid"] as? Bool ?? true
            XCTAssertEqual(plain, isValid ? row.bytes("plaintext") : nil, row.text("name"))
        }

        for row in vectors.rows("sealRefusals") {
            let signingKey = parties["host"].keys.signing
            XCTAssertThrowsError(try PublicKeys(signing: signingKey, receiving: row.bytes("receivingPublicKey")))
        }
    }
}
