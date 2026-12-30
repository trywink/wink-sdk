// swift-format-ignore-file: NeverForceUnwrap

import Foundation
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

/// All requests, including unexpected ones, stop here.
private final class PartFixture: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let url = request.url!
        let name = url.lastPathComponent
        var headers = [String: String]()
        var status = 200
        var responseURL = url
        var body = ""
        switch (request.httpMethod, name) {
        case ("GET", "upload"):
            body = #"{"partSize":5242880,"parts":["https://parts.invalid/forbidden","https://parts.invalid/second"]}"#
        case ("POST", "complete"): status = 204
        case ("PUT", "hold"): return
        case ("PUT", "quota"), ("PUT", "other"):
            status = 429
            body = name == "quota" ? #"{"error":"file_budget"}"# : #"{"error":"busy"}"#
        case ("PUT", "inactive"), ("PUT", "suspended"), ("PUT", "wrong-status"), ("PUT", "elsewhere"):
            status = name == "inactive" ? 403 : 429
            if name == "elsewhere" { responseURL = URL(string: "https://parts.invalid/elsewhere")! }
            body =
                name == "inactive" || name == "wrong-status"
                ? #"{"error":"inactive"}"# : #"{"error":"suspended","retryAt":4102444800000}"#
        case ("PUT", "missing"): break
        case ("PUT", "ok"), ("PUT", "second"), ("PUT", "denied"), ("PUT", "moved"):
            if name == "denied" { status = 403 }
            if name == "moved" { responseURL = url.appendingPathComponent("redirected") }
            if request.value(forHTTPHeaderField: "Authorization") != nil || request.value(forHTTPHeaderField: "Cookie") != nil {
                status = 401
            }
            headers["ETag"] = #""second""#
        default:
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        let response = HTTPURLResponse(url: responseURL, statusCode: status, httpVersion: nil, headerFields: headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        if !body.isEmpty { client?.urlProtocol(self, didLoad: Data(body.utf8)) }
        client?.urlProtocolDidFinishLoading(self)
    }
    static var configuration: URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [PartFixture.self]
        configuration.timeoutIntervalForRequest = 5
        return configuration
    }
}

@available(macOS 26, iOS 26, *)
extension RelayDevice {
    fileprivate func authorizeFixture() {
        token = "synthetic"
        expiry = .distantFuture
        isEnrolled = true
    }
}

@Suite struct RelayPartTests {
    private let fm = FileManager.default
    private var scratch: URL { testFolder.appendingPathComponent(UUID().uuidString) }
    private let origin = "https://relay.invalid"

    /// The system would add the app's name and build, and the user's languages.
    @Test func nothingIsSaidOfTheApp() {
        guard #available(macOS 26, iOS 26, *) else { return }
        let parts = URLSessionConfiguration.ephemeral
        _ = RelayPartUploader(directory: testFolder, configuration: parts)
        for configuration in [RelayDevice.makeSession().configuration, parts] {
            #expect(configuration.httpAdditionalHeaders as? [String: String] == ["User-Agent": "Wink", "Accept-Language": "en"])
        }
    }

    @Test func approvedDestinations() throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let storage = "https://files.example"
        let part = URL(string: storage + "/p?signature=opaque")!
        let grant = try RelayAnswer.decode(
            RelayAnswer.Upload.self,
            from: Data(
                #"{"backgroundUploadOrigins":["https://files.example"]}"#.utf8
            )
        )
        let withoutOrigins = try RelayAnswer.decode(RelayAnswer.Upload.self, from: Data())
        #expect(RelayDevice.canEndInBackground(URL(string: origin + "/p")!, origin: origin))
        #expect(RelayDevice.canEndInBackground(part, origin: origin, allowedOrigins: grant.backgroundUploadOrigins))
        #expect(!RelayDevice.canEndInBackground(part, origin: origin, allowedOrigins: withoutOrigins.backgroundUploadOrigins))
        #expect(!RelayDevice.canEndInBackground(part, origin: origin, allowedOrigins: []))
        #expect(!RelayDevice.canEndInBackground(part, origin: origin, allowedOrigins: [storage + "/p", "https://*.example"]))
        #expect(!RelayDevice.canEndInBackground(part, origin: "http://localhost", allowedOrigins: [storage]))
        for address in [
            "https://relay.invalid:444", "https://relay.invalid.other", "https://user@relay.invalid",
            "https://files.example.other", "https://files.example:444", "https://user@files.example",
            "http://files.example", "https://files.example/p#fragment",
        ] {
            #expect(!RelayDevice.canEndInBackground(URL(string: address)!, origin: origin, allowedOrigins: [storage]))
        }
    }

    @Test func stagingAndTerminalResults() async throws {
        let folder = scratch
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: folder) }
        let other = folder.appendingPathComponent("keep")
        try Data([1]).write(to: other)
        try Data([2]).write(to: folder.appendingPathComponent(UUID().uuidString + ".winkpart"))
        let uploader = RelayPartUploader(directory: folder, configuration: PartFixture.configuration)
        let bytes = Data(repeating: 3, count: 5_242_880)
        let url = URL(string: origin)!
        let tag = try await uploader.put(bytes, to: url.appendingPathComponent("ok"))
        #expect(tag == #""second""#)
        #expect(try fm.contentsOfDirectory(atPath: folder.path) == ["keep"])
        for path in ["denied", "missing", "moved", "offline"] {
            await #expect(throws: URLError.self) { try await uploader.put(bytes, to: url.appendingPathComponent(path)) }
            #expect(try fm.contentsOfDirectory(atPath: folder.path) == ["keep"])
        }
    }

    @Test func backgroundQuotaOnlyFromTheRelay() async throws {
        let folder = scratch
        defer { try? fm.removeItem(at: folder) }
        let uploader = RelayPartUploader(directory: folder, configuration: PartFixture.configuration)
        let url = URL(string: origin + "/quota")!
        do {
            _ = try await uploader.put(Data([1]), to: url, origin: origin)
            Issue.record("The proxy quota was ignored")
        } catch let error as RelayFailure {
            #expect(error.status == 429 && error.code == "file_budget")
        }
        for address in ["https://parts.invalid/quota", origin + "/other"] {
            await #expect(throws: URLError.self) {
                try await uploader.put(Data([1]), to: URL(string: address)!, origin: origin)
            }
        }
        #expect(try fm.contentsOfDirectory(atPath: folder.path).isEmpty)
    }

    @Test func onlyTheRelayMaySuspendAnUpload() async throws {
        let folder = scratch
        defer { try? fm.removeItem(at: folder) }
        let uploader = RelayPartUploader(directory: folder, configuration: PartFixture.configuration)
        for (code, status) in [("inactive", 403), ("suspended", 429)] {
            do {
                _ = try await uploader.put(Data([1]), to: URL(string: origin + "/" + code)!, origin: origin)
                Issue.record("The proxy's account refusal was ignored")
            } catch let failure as RelayFailure {
                #expect(failure.status == status && failure.code == code)
                if code == "suspended" { #expect(failure.retryAt == Date(timeIntervalSince1970: 4_102_444_800)) }
            }
        }
        for address in [
            "https://parts.invalid/suspended", "https://parts.invalid/inactive", origin + "/wrong-status", origin + "/elsewhere",
        ] {
            await #expect(throws: URLError.self) {
                try await uploader.put(Data([1]), to: URL(string: address)!, origin: origin)
            }
        }
        #expect(try fm.contentsOfDirectory(atPath: folder.path).isEmpty)
    }

    @Test func cancelAndRetry() async throws {
        let folder = scratch
        defer { try? fm.removeItem(at: folder) }
        let uploader = RelayPartUploader(directory: folder, configuration: PartFixture.configuration)
        let url = URL(string: origin)!
        let bytes = Data(repeating: 4, count: 1024)
        let pending = Task { try await uploader.put(bytes, to: url.appendingPathComponent("hold")) }
        defer { pending.cancel() }
        var files: [URL] = []
        for _ in 0..<200 {
            files = ((try? fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [])
                .filter { $0.pathExtension == "winkpart" } // not the temporary file it is written through
            if !files.isEmpty { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        let part = try #require(files.first)
        await #expect(throws: URLError(.resourceUnavailable)) { try await uploader.put(bytes, to: url) }
        #expect(try Data(contentsOf: part) == bytes)
        let permissions = try fm.attributesOfItem(atPath: part.path)[.posixPermissions] as? Int
        #expect(permissions == 0o600)
        pending.cancel()
        do {
            _ = try await pending.value
            Issue.record("Cancelled PUT succeeded")
        } catch let error as URLError { #expect(error.code == .cancelled) }
        #expect(try fm.contentsOfDirectory(atPath: folder.path).isEmpty)
        let tag = try await uploader.put(bytes, to: url.appendingPathComponent("ok"))
        #expect(tag == #""second""#)
    }

    @Test func retryUsesOnlyUntaggedPart() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let folder = scratch
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: folder) }
        let host = try Identity()
        let phone = try Identity()
        let state = RelayState(
            origin: origin,
            channel: Data(count: 16),
            kid: phone.keys.kid.relayHex,
            signing: host.keys.signing,
            receiving: host.keys.receiving
        )
        let session = URLSession(configuration: PartFixture.configuration)
        defer { session.cancelAll() }
        let device = try RelayDevice(folder: folder, state: state, identity: phone, session: session)
        await device.authorizeFixture()
        let file = Instruction.Attachment.File(id: String(repeating: "a", count: 32), key: "key", sha256: "hash", size: 5_242_881)
        let record = folder.appendingPathComponent("parts.json")
        let declaration = try RelayDevice.Declaration(
            bytes: SealedFile.plainByteCount(ofSealed: file.size),
            mediaType: .video,
            durationMs: 1_000
        )
        let upload = RelayDevice.Upload(file: file, tags: ["first"], partSize: 5_242_880, declaration: declaration)
        try JSONEncoder().encode(upload).write(to: record)
        try Data(repeating: 8, count: file.size).write(to: folder.appendingPathComponent("ciphertext"))
        let prepared = try await device.prepareUpload(
            of:
                folder.appendingPathComponent("absent.mp4"),
            contentType: "video/mp4",
            in: folder
        )
        _ = try await device.upload(prepared)
        let saved = try JSONDecoder().decode(RelayDevice.Upload.self, from: Data(contentsOf: record))
        #expect(saved.file == file)
        #expect(saved.declaration == declaration)
        #expect(saved.tags == ["first", #""second""#])
    }
}
