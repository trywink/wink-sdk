import Foundation
import XCTest

@testable import WinkSealed

/// The requests that Wink Cloud refuses, as far as what they carry can be checked here.
///
/// What Wink Cloud knows by itself (accounts, sessions, quotas and what it keeps) is for its own tests.
@available(macOS 26, iOS 26, *)
final class RefusalTests: XCTestCase {
    /// How far a request can be checked here.
    private enum Outcome {
        /// Every check of its bytes passed.
        case accepted
        /// The reason for its refusal was checked in another way.
        case asserted
        /// Its bytes are well made, and only Wink Cloud knows why it is refused.
        case parsedOnly
        /// Only Wink Cloud can check anything of it.
        case skipped
    }

    private struct Request {
        let group: String
        let name: String
        let bytes: Data
        /// The error that Wink Cloud answers with, or nil when it takes the request.
        let error: String?
        /// What Wink Cloud knows.
        let state: Row
        let row: Row

        init(_ row: Row, state: Row) {
            group = row.text("group")
            name = group + " " + row.text("name")
            bytes = row.bytes("body") + Data(count: row["zeros"] as? Int ?? 0)
            error = (row["expect"] as! Row)["error"] as? String
            self.state = state.merging(row["state"] as? Row ?? [:]) { _, own in own }
            self.row = row
        }

        /// The name that this module gives to the same error.
        var sealError: String? {
            switch error {
            case "unsupported_suite": "unknown_suite"
            case "unsupported_format", "too_large": "malformed"
            case "wrong_id": "wrong_keys"
            default: error
            }
        }
    }

    private var channel = Data()
    private var parties: Parties!
    private var host: PublicKeys { parties["host"].keys }

    func testRefusals() throws {
        let vectors = try VectorFile.refusals.read()
        channel = vectors.bytes("channel")
        parties = try Parties()

        var counts: [Outcome: Int] = [:]
        for row in vectors.rows() {
            guard row["body"] is String else {
                counts[.skipped, default: 0] += 1
                continue
            }
            let request = Request(row, state: vectors["state"] as! Row)
            do {
                let outcome = try check(request)
                if outcome == .accepted { XCTAssertNil(request.sealError, request.name) }
                counts[outcome, default: 0] += 1
            } catch let error as SealError {
                XCTAssertEqual(error.rawValue, request.sealError, request.name)
                counts[.asserted, default: 0] += 1
            }
        }

        let assertedCount = counts[.accepted, default: 0] + counts[.asserted, default: 0]
        print("Requests: \(assertedCount) asserted, \(counts[.parsedOnly, default: 0]) parsed, \(counts[.skipped, default: 0]) skipped")
        XCTAssertGreaterThanOrEqual(assertedCount, 140)
    }

    private func check(_ request: Request) throws -> Outcome {
        switch request.group {
        case "POST /v2/channels": try checkChannelRequest(request)
        case "POST /session": try checkSession(request)
        case "POST /devices": try checkEnrolment(request)
        case "POST /invitations": try checkInvitation(request)
        case "POST /devices/<id>/certificate": try checkCertificate(request)
        case let group where group.contains("/envelopes"): try checkEnvelope(request)
        default: .skipped
        }
    }
}

// MARK: - Pairing and sessions

@available(macOS 26, iOS 26, *)
extension RefusalTests {
    private func checkChannelRequest(_ request: Request) throws -> Outcome {
        _ = try PublicKeys.ofChannelRequest(request.bytes)
        return .accepted
    }

    private func checkSession(_ request: Request) throws -> Outcome {
        let onlyWinkCloudKnows = ["unknown_key", "revoked", "rate_limited"].contains(request.error)
        guard !onlyWinkCloudKnows else { return .skipped }

        let kid = request.bytes.dropFirst(2 + ByteCount.identifier).prefix(ByteCount.identifier)
        let signer = parties.allKeys.first { $0.kid == kid } ?? host
        try signer.checkSession(
            request.bytes,
            channel: channel,
            origins: Set(request.state["origins"] as! [String]),
            challenge: request.state.rows("challenges")[0].bytes("challenge")
        )
        return .accepted
    }

    private func checkEnrolment(_ request: Request) throws -> Outcome {
        let isWellMade = ["device_exists", "too_many_devices"].contains(request.error)
        let isAboutItsBytes = [nil, "malformed", "wrong_channel", "bad_key", "bad_signature"].contains(request.error)
        guard isWellMade || isAboutItsBytes else { return .skipped }

        _ = try PublicKeys.ofEnrolment(request.bytes, channel: channel)
        return isWellMade ? .parsedOnly : .accepted
    }

    private func checkInvitation(_ request: Request) throws -> Outcome {
        guard request.error != "not_host" else { return .skipped }

        try host.checkInvitation(request.bytes, channel: channel)
        let isWellMade = ["id_taken", "bad_expiry"].contains(request.error)
        return isWellMade ? .parsedOnly : .accepted
    }

    private func checkCertificate(_ request: Request) throws -> Outcome {
        let errorsOfItsBytes = [nil, "malformed", "wrong_channel", "wrong_id", "wrong_keys", "bad_signature"]
        guard errorsOfItsBytes.contains(request.error) else { return .skipped }

        let device = try host.certificate(request.bytes, channel: channel, device: request.row.bytes("path"))
        try require(parties.allKeys.contains(device), .wrongKeys)
        return .accepted
    }
}

// MARK: - Envelopes

@available(macOS 26, iOS 26, *)
extension RefusalTests {
    private func checkEnvelope(_ request: Request) throws -> Outcome {
        let isAnothersTask = request.error == "unknown" && request.group == "POST /envelopes"
        let onlyWinkCloudKnows = ["unauthorized", "revoked", "not_enrolled", "inactive", "unknown", "not_waiting"]
        guard isAnothersTask || !onlyWinkCloudKnows.contains(request.error ?? "") else { return .skipped }

        let envelope = try Envelope(request.bytes)
        try require(envelope.channel == channel, .wrongChannel)

        switch request.error {
        case nil, "bad_signature":
            try checkSignature(of: request)
            return .accepted
        case "wrong_sender":
            XCTAssertNotEqual(envelope.sender, parties[request.row.text("session")].keys.kid, request.name)
            return .asserted
        case "wrong_id":
            assertReplacesAnother(envelope, request)
            return .asserted
        case "bad_recipient":
            try checkSignature(of: request)
            assertIsForSomebodyElse(envelope, request)
            return .asserted
        case "unknown":
            try checkSignature(of: request)
            try assertIsAboutAnothersTask(envelope, request)
            return .asserted
        case "malformed", "too_large", "unsupported_suite", "unsupported_format", "wrong_channel":
            // Reading it should have thrown.
            return .accepted
        default:
            return .parsedOnly
        }
    }

    private func checkSignature(of request: Request) throws {
        let sender = parties[request.row.text("session")].keys
        try sender.checkSignature(of: request.bytes, for: .envelope)
    }

    /// It has another identifier than the envelope that it would replace, or is about another instruction.
    private func assertReplacesAnother(_ envelope: Envelope, _ request: Request) {
        let id = request.row.text("path")
        guard let replaced = request.state.rows("envelopes").first(where: { $0.text("id") == id }) else {
            XCTAssertNotEqual(envelope.id, id, request.name)
            return
        }
        XCTAssertEqual(envelope.id, id, request.name)
        XCTAssertNotEqual(envelope.about, replaced["about"] as? String, request.name)
    }

    /// The computer writes to the devices that are in, one at a time, and a device to the computer.
    private func assertIsForSomebodyElse(_ envelope: Envelope, _ request: Request) {
        let devices = request.state.rows("devices").filter { $0.text("state") == "enrolled" }
        let isFromTheHost = request.row.text("session") == "host"
        let allowed = isFromTheHost ? devices.map { parties[$0.text("name")].keys.kid } : [host.kid]
        XCTAssertFalse(envelope.recipients.count == 1 && allowed.contains(envelope.recipients[0]), request.name)
    }

    private func assertIsAboutAnothersTask(_ envelope: Envelope, _ request: Request) throws {
        let task = try XCTUnwrap(request.state.rows("envelopes").first { $0.text("id") == envelope.about }, request.name)
        XCTAssertNotEqual(parties[task.text("sender")].keys.kid, envelope.sender, request.name)
    }
}
