import Foundation
import XCTest

@testable import WinkSealed

@available(macOS 26, iOS 26, *)
final class PairingTests: XCTestCase {
    /// The moment that the vectors were made around, in milliseconds since 1970.
    private let now: UInt64 = 1_797_417_000_000

    /// From the computer's channel request to the session of a device, with the vectors and with new objects.
    func testPairing() throws {
        let vectors = try VectorFile.pairing.read()
        let rows = vectors.rows()
        let (request, invited, enrolled, certified, session) = (rows[0], rows[1], rows[2], rows[3], rows[4])
        let parties = try Parties()
        let host = parties["host"]
        let page = parties["page"]
        let phone = parties["phone"]
        let channel = vectors.bytes("channel")

        for bytes in [request.bytes("bytes"), try host.channelRequest()] {
            XCTAssertEqual(try PublicKeys.ofChannelRequest(bytes), host.keys)
        }

        let vectorReference = try Reference(invited.text("reference"))
        XCTAssertEqual(vectorReference.text, invited.text("reference"))
        XCTAssertEqual(vectorReference.id, invited.bytes("invitationId"))
        XCTAssertEqual(vectorReference.tag, invited.bytes("tag"))

        let new = try host.invite(channel: channel, now: now, expires: now + 60_000)
        for (reference, bytes) in [(vectorReference, invited.bytes("bytes")), new] {
            let invitation = try Invitation(bytes, reference: reference, now: now)
            XCTAssertEqual(invitation.host, host.keys)

            var enrolments = [try page.enrol(invitation, name: enrolled.text("label"))]
            if reference.id == vectorReference.id { enrolments.append(enrolled.bytes("bytes")) }
            for bytes in enrolments {
                let pending = PendingInvitation(expires: invitation.expires, secret: reference.secret)
                let enrolment = try host.checkEnrolment(
                    bytes,
                    channel: channel,
                    now: now,
                    invitations: [reference.id: pending]
                )
                XCTAssertEqual(enrolment.name, enrolled.text("label"))

                for certificate in [certified.bytes("bytes"), try host.certificate(enrolment, issued: now)] {
                    let keys = try host.keys.certificate(certificate, channel: channel, device: page.keys.kid)
                    XCTAssertEqual(keys, page.keys)
                }
            }
        }

        let origin = session.text("origin")
        let challenge = session.bytes("challenge")
        let newSession = try phone.session(channel: channel, address: origin, challenge: challenge)
        for bytes in [session.bytes("bytes"), newSession] {
            try phone.keys.checkSession(bytes, channel: channel, origins: [origin], challenge: challenge)
        }
    }

    func testReaders() throws {
        let vectors = try VectorFile.readers.read()
        let host = try Parties()["host"]
        let hostState = vectors["hostState"] as! Row

        for row in vectors.rows("invitations") + vectors.rows("enrolments") {
            let expected = row["expect"] as! Row
            do {
                if let reference = row["reference"] as? String {
                    let now = row["now"] as! UInt64
                    _ = try Invitation(row.bytes("invitation"), reference: Reference(reference), now: now)
                } else {
                    let state = row["state"] as? Row ?? hostState
                    _ = try host.checkEnrolment(
                        row.bytes("enrolment"),
                        channel: vectors.bytes("channel"),
                        now: hostState["now"] as! UInt64,
                        invitations: pendingInvitations(in: state)
                    )
                }
                XCTAssertEqual(expected["open"] as? Bool, true, row.text("name"))
            } catch let error as SealError {
                XCTAssertEqual(error.rawValue, expected["drop"] as? String, row.text("name"))
            }
        }
    }

    private func pendingInvitations(in state: Row) -> [Data: PendingInvitation] {
        let invitations = state.rows("invitations").map { row in
            let secret = row["secret"] is String ? row.bytes("secret") : nil
            return (row.bytes("id"), PendingInvitation(expires: row["expires"] as! UInt64, secret: secret))
        }
        return Dictionary(uniqueKeysWithValues: invitations)
    }
}

// MARK: - The name of a device

@available(macOS 26, iOS 26, *)
extension PairingTests {
    func testDeviceLabel() throws {
        let vectors = try VectorFile.pairing.read()
        let enrolled = vectors.rows()[2]
        let parties = try Parties()
        let host = parties["host"]
        let device = parties["page"].keys.kid
        let channel = vectors.bytes("channel")
        let wrapped = enrolled.bytes("sealedLabel")
        XCTAssertEqual(try host.deviceLabel(wrapped, channel: channel, device: device), enrolled.text("label"))

        func wrap(_ padded: Data) throws -> Data {
            try host.keys.wrap(padded, info: Purpose.deviceName.label, aad: channel + device)
        }
        for name in ["", "café 📱", String(repeating: "📱", count: 16)] {
            let bytes = Data(name.utf8)
            let wrapped = try wrap(bytes + Data(count: 64 - bytes.count))
            XCTAssertEqual(try host.deviceLabel(wrapped, channel: channel, device: device), name)
        }

        func assertRefused(_ wrapped: Data, by reader: Identity, channel: Data, device: Data, line: UInt = #line) {
            XCTAssertThrowsError(try reader.deviceLabel(wrapped, channel: channel, device: device), line: line) { error in
                XCTAssertEqual(error as? SealError, .badLabel, line: line)
            }
        }
        assertRefused(wrapped, by: parties["phone"], channel: channel, device: device)
        assertRefused(wrapped, by: host, channel: channel, device: parties["phone"].keys.kid)
        assertRefused(wrapped, by: host, channel: Data(count: 16), device: device)
        // The same bytes, cut at another place.
        assertRefused(wrapped, by: host, channel: channel.dropLast(), device: channel.suffix(1) + device)
        assertRefused(wrapped.dropLast(), by: host, channel: channel, device: device)
        assertRefused(wrapped + Data([0]), by: host, channel: channel, device: device)

        var altered = wrapped
        altered[altered.count - 1] ^= 1
        assertRefused(altered, by: host, channel: channel, device: device)

        let zeroInside = Data([65, 0, 66]) + Data(count: 61)
        let notUTF8 = Data([255]) + Data(count: 63)
        for padded in [zeroInside, notUTF8, Data(count: 63), Data(count: 65)] {
            assertRefused(try wrap(padded), by: host, channel: channel, device: device)
        }
    }
}

// MARK: - The address that is signed

@available(macOS 26, iOS 26, *)
extension PairingTests {
    func testOrigins() throws {
        for row in try VectorFile.pairing.read().rows("origins") {
            let address = row.text("address")
            XCTAssertEqual(RelayOrigin.canonical(address, development: false), row["origin"] as? String, address)
            XCTAssertEqual(RelayOrigin.canonical(address, development: true), row["development"] as? String, address)
        }
    }

    #if os(macOS) || os(Linux)
    /// The computer takes an address of the local network in any build, and a device only in a debug one.
    func testWhoSignsAnAddressOfTheLocalNetwork() throws {
        let identity = try Identity()
        let channel = Data(count: 16)
        let challenge = Data(count: 32)
        for row in try VectorFile.pairing.read().rows("origins") {
            let address = row.text("address")
            let hostOrigin = row["development"] as? String
            let releaseOrigin = row["origin"] as? String
            XCTAssertEqual(RelayOrigin.host(address), hostOrigin, address)
            XCTAssertEqual(RelayOrigin.requiresHostWarning(address), hostOrigin != nil && releaseOrigin == nil, address)

            #if DEBUG
            let deviceOrigin = hostOrigin
            #else
            let deviceOrigin = releaseOrigin
            #endif
            XCTAssertEqual(RelayOrigin.canonical(address), deviceOrigin, address)

            for (origin, sign) in [(hostOrigin, identity.hostSession), (deviceOrigin, identity.session)] {
                guard let origin else {
                    XCTAssertThrowsError(try sign(channel, address, challenge)) { error in
                        XCTAssertEqual(error as? SealError, .wrongOrigin, address)
                    }
                    continue
                }
                let session = try sign(channel, address, challenge)
                try identity.keys.checkSession(session, channel: channel, origins: [origin], challenge: challenge)
            }
        }
    }
    #endif
}
