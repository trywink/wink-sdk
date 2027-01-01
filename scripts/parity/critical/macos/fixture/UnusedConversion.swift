import Foundation

extension WinkMedia {
    typealias TranscodeVideo = @Sendable () -> Void
    static func transcodeVideo() { fatalError() }
    static func prepareVideo(file: URL, bytes: Int, scratch: URL, transcode: @escaping TranscodeVideo) async throws -> Version {
        fatalError()
    }
    static func prepareImageOrAudio(file: URL, contentType: String, scratch: URL) async -> Self? { fatalError() }
}
