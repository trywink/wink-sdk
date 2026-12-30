import Foundation
import WinkSealed
import os

/// Uploads the parts of files in a session of the system, one at a time, so that a part can end after the person leaves the app.
actor RelayPartUploader {
    /// How long a part may take, in seconds.
    private static let timeout: TimeInterval = 300
    /// How often it is checked that what an earlier launch left has ended, and how many times.
    private static let drainInterval: Duration = .milliseconds(100)
    private static let maximumDrainChecks = 50
    private static let partExtension = "winkpart"

    #if os(iOS)
    static let directory = LocalNames.home.appendingPathComponent(LocalNames.parts, isDirectory: true)
    static let shared: RelayPartUploader = {
        let identifier = (Bundle.main.bundleIdentifier ?? "app") + "." + LocalNames.parts
        let configuration = URLSessionConfiguration.background(withIdentifier: identifier)
        configuration.sessionSendsLaunchEvents = false
        configuration.isDiscretionary = false
        return RelayPartUploader(directory: directory, configuration: configuration)
    }()
    #endif

    /// Where each part is while it goes, because the system reads it from a file.
    private let directory: URL
    private let delegate = PartDelegate()
    private let session: URLSession
    private var recovery: Task<Void, Error>?
    private var isBusy = false

    init(directory: URL, configuration: URLSessionConfiguration) {
        self.directory = directory
        configuration.sayNothingOfTheApp()
        configuration.httpShouldSetCookies = false
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForResource = Self.timeout
        session = URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
    }

    /// Uploads a part.
    ///
    /// - Parameters:
    ///   - part: Its sealed bytes.
    ///   - url: Where it goes.
    ///   - origin: The address of Wink Cloud, which may refuse it for a limit.
    /// - Returns: What the part is known by.
    /// - Throws: What kept it from being taken.
    func put(_ part: Data, to url: URL, origin: String? = nil) async throws -> String {
        try await recover()
        try Task.checkCancellation()
        guard !isBusy else { throw URLError(.resourceUnavailable) }
        isBusy = true
        defer { isBusy = false }

        let file = directory.appendingPathComponent(UUID().uuidString).appendingPathExtension(Self.partExtension)
        defer { try? FileManager.default.removeItem(at: file) }
        try write(part, to: file)
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        request.setValue(String(part.count), forHTTPHeaderField: "Content-Length")
        let task = session.uploadTask(with: request, fromFile: file)
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                delegate.wait(for: task, origin: origin, continuation: continuation)
                if Task.isCancelled { task.cancel() } else { task.resume() }
            }
        } onCancel: { [delegate] in
            delegate.cancel(task)
        }
    }

    private func write(_ part: Data, to file: URL) throws {
        var folder = directory
        try FileManager.default.createDirectory(
            at: folder,
            withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700]
        )
        try checkDirectory()
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try folder.setResourceValues(values)

        var attributes: [FileAttributeKey: Any] = [.posixPermissions: 0o600]
        #if os(iOS)
        attributes[.protectionKey] = FileProtectionType.completeUntilFirstUserAuthentication
        #endif
        let isWritten = FileManager.default.createFile(atPath: file.path, contents: part, attributes: attributes)
        guard isWritten else { throw CocoaError(.fileWriteUnknown) }
    }

    /// Checks that the folder is one, and not a link to another.
    private func checkDirectory() throws {
        let attributes = try FileManager.default.attributesOfItem(atPath: directory.path)
        guard attributes[.type] as? FileAttributeType == .typeDirectory else { throw CocoaError(.fileWriteUnknown) }
    }
}

// MARK: - After a restart

extension RelayPartUploader {
    /// Ends what an earlier launch left on its way, once for each launch.
    ///
    /// Nobody waits for its answer any more, and it must not go while the same part goes again. Until it has ended nothing is uploaded, and
    /// the next upload checks it again.
    ///
    /// - Throws: That it has not ended.
    func recover() async throws {
        if let recovery { return try await recovery.value }
        let task = Task { try await self.endLeftovers() }
        recovery = task
        do {
            try await task.value
        } catch {
            recovery = nil
            throw error
        }
    }

    private func endLeftovers() async throws {
        for task in await session.allTasks { task.cancel() }
        for _ in 0..<Self.maximumDrainChecks {
            if await session.allTasks.isEmpty { return try removeLeftoverParts() }
            try await Task.sleep(for: Self.drainInterval)
        }
        throw URLError(.timedOut)
    }

    private func removeLeftoverParts() throws {
        guard FileManager.default.fileExists(atPath: directory.path) else { return }
        try checkDirectory()
        let files = try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
        for file in files where try Self.isPart(file) { try FileManager.default.removeItem(at: file) }
    }

    private static func isPart(_ file: URL) throws -> Bool {
        let hasPartName = file.pathExtension == partExtension && UUID(uuidString: file.deletingPathExtension().lastPathComponent) != nil
        guard hasPartName else { return false }
        let values = try file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
        return values.isRegularFile == true && values.isSymbolicLink == false
    }
}

// MARK: - What is answered

extension RelayPartUploader {
    /// The longest refusal that is read, in bytes.
    fileprivate static let maximumRefusalSize = 4096

    /// Returns what a part that is up is known by.
    ///
    /// - Throws: A ``RelayFailure`` when Wink Cloud refused it for a limit, or that it was not taken.
    static func tag(in response: URLResponse, body: Data, url: URL, origin: String?) throws -> String {
        try checkLimit(response, body: body, url: url, origin: origin)
        guard let response = response as? HTTPURLResponse, response.url == url, (200...299).contains(response.statusCode),
            let tag = response.value(forHTTPHeaderField: "ETag"), !tag.isEmpty
        else { throw URLError(.badServerResponse) }
        return tag
    }

    /// Checks that Wink Cloud did not refuse a part for an account suspension or a file limit.
    ///
    /// Only Wink Cloud can say that. What a storage answers is one more failure on the way.
    ///
    /// - Throws: A ``RelayFailure`` with the reason.
    static func checkLimit(_ response: URLResponse, body: Data, url: URL, origin: String?) throws {
        guard let origin, RelayOrigin.canonical(url.absoluteString) == origin, let response = response as? HTTPURLResponse,
            response.url == url, [403, 429].contains(response.statusCode), body.count <= maximumRefusalSize,
            let refused = try? RelayAnswer.decode(RelayAnswer.Refused.self, from: body)
        else { return }
        switch (response.statusCode, refused.error) {
        case (403, "inactive"), (429, "suspended"):
            try RelayFailure.check(response, body)
        case (429, "over_cap"):
            let cap = refused.cap.flatMap(SendCap.init(rawValue:))
            guard let cap, [.weeklyMedia, .serviceMedia].contains(cap), let retryAt = refused.retryAt else { return }
            throw RelayFailure(status: 429, code: "over_cap", cap: cap, retryAt: retryAt)
        case (429, Refusal.Code.fileBudget):
            throw RelayFailure(status: 429, code: Refusal.Code.fileBudget, retryAt: refused.retryAt)
        default:
            return
        }
    }
}

/// Hands the answer to a part to who waits for it.
///
/// One that is cancelled ends as the others do, when the system says that it has.
private final class PartDelegate: NSObject, URLSessionDataDelegate, Sendable {
    private struct Waiting {
        let task: URLSessionTask
        let origin: String?
        let continuation: CheckedContinuation<String, Error>
        var body = Data()
    }

    private let waiting = OSAllocatedUnfairLock<Waiting?>(initialState: nil)

    func wait(for task: URLSessionTask, origin: String?, continuation: CheckedContinuation<String, Error>) {
        waiting.withLock { $0 = Waiting(task: task, origin: origin, continuation: continuation) }
    }

    func cancel(_ task: URLSessionTask) {
        let isWaited = waiting.withLock { $0?.task === task }
        if isWaited { task.cancel() }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let status = (dataTask.response as? HTTPURLResponse)?.statusCode, status == 403 || status == 429 else { return }
        waiting.withLock { waiting in
            guard let known = waiting?.body.count, waiting?.task === dataTask else { return }
            // One byte too many is enough to know that it is too long.
            waiting?.body.append(data.prefix(RelayPartUploader.maximumRefusalSize + 1 - known))
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let ended = waiting.withLock { waiting -> Waiting? in
            guard waiting?.task === task else { return nil }
            defer { waiting = nil }
            return waiting
        }
        guard let ended else { return }
        let result = Result {
            if let error { throw error }
            guard let response = task.response, let url = task.originalRequest?.url else { throw URLError(.badServerResponse) }
            return try RelayPartUploader.tag(in: response, body: ended.body, url: url, origin: ended.origin)
        }
        ended.continuation.resume(with: result)
    }
}
