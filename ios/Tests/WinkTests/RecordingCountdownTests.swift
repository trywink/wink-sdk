import AVFoundation
import Foundation
import Testing

@testable import Wink

@Test func recordingCountdownRoundsUpUntilEachExactDeadline() {
    let start = ContinuousClock.now
    for (mode, seconds) in [(RecordingCountdown.Limit.video, 45), (.voice, 60)] {
        let timer = RecordingCountdown(mode, at: start)
        #expect(timer.remaining(at: start - .seconds(2)) == seconds)
        #expect(timer.deadline == start + .seconds(seconds))
        for tick in 0..<seconds {
            let beginning = start + .seconds(tick)
            let almost = beginning + .seconds(1) - .nanoseconds(1)
            #expect(timer.remaining(at: beginning) == seconds - tick)
            #expect(mode.elapsed(remaining: timer.remaining(at: beginning)) == tick)
            #expect(mode.elapsed(remaining: timer.remaining(at: almost)) == tick)
            #expect(timer.remaining(at: almost) == seconds - tick)
            #expect(timer.nextTick(after: almost) == beginning + .seconds(1))
        }
        #expect(timer.remaining(at: timer.deadline) == 0)
        #expect(mode.elapsed(remaining: timer.remaining(at: timer.deadline)) == seconds)
        #expect(mode.elapsed(remaining: timer.remaining(at: timer.deadline + .seconds(2))) == seconds)
        #expect(timer.remaining(at: timer.deadline + .seconds(3600)) == 0)
        #expect(timer.nextTick(after: timer.deadline) == nil)
    }
}

@Test func recordingCountdownStartsOnlyWhenReplayKitAcceptsTheMode() throws {
    let start = ContinuousClock.now
    for microphone in [false, true] {
        for area: CGRect? in [nil, CGRect(x: 20, y: 30, width: 200, height: 300)] {
            var screen = ScreenRecording()
            screen.open(access: .granted)
            _ = screen.selectMicrophone(microphone, access: .granted)
            let id = screen.id
            let prepared = screen.prepare(area: area, access: .granted, isAvailable: true)
            #expect(prepared)
            #expect(screen.countdown == nil)
            let premature = screen.tick(id, at: start + .seconds(500))
            #expect(!premature)
            #expect(screen.didStart(.started(isMicrophoneOn: microphone), access: .granted, at: start) == .record)
            #expect(screen.remaining == 45)
            let deadline = try #require(screen.countdown?.deadline)
            #expect(deadline == start + .seconds(45))
            let early = screen.tick(id, at: deadline - .nanoseconds(1))
            #expect(!early)
            #expect(screen.remaining == 1)
            let due = screen.tick(id, at: deadline)
            #expect(due)
            #expect(screen.remaining == 0)
            let first = screen.stop()
            let duplicate = screen.stop()
            let delayed = screen.tick(id, at: deadline + .seconds(2))
            #expect(first && !duplicate && !delayed)
            #expect(screen.phase == .stopping)
            #expect(screen.area == area)
        }
    }
}

@Test func recordingCountdownRejectsPreviousVisitAndResumesWithoutDrift() {
    var screen = ScreenRecording()
    screen.open(access: .granted)
    let old = screen.id
    screen.cancel()
    screen.open(access: .granted)
    let current = screen.id
    #expect(current != old)
    let prepared = screen.prepare(area: nil, access: .granted, isAvailable: true)
    #expect(prepared)
    let start = ContinuousClock.now
    #expect(screen.didStart(.started(isMicrophoneOn: false), access: .granted, at: start) == .record)
    let stale = screen.tick(old, at: start + .seconds(500))
    #expect(!stale)
    #expect(screen.remaining == 45)
    let resumed = screen.tick(current, at: start + .milliseconds(32_800))
    #expect(!resumed)
    #expect(screen.remaining == 13)
    #expect(screen.countdown?.nextTick(after: start + .milliseconds(32_800)) == start + .seconds(33))
    let outOfOrder = screen.tick(current, at: start + .seconds(10))
    #expect(!outOfOrder)
    #expect(screen.remaining == 13)
    let expired = screen.tick(current, at: start + .seconds(500))
    #expect(expired)
    #expect(screen.remaining == 0)
}

@Test func recordingCountdownNeverStartsForCancelledOrUnexpectedAudio() {
    for cancel in [false, true] {
        var screen = ScreenRecording()
        screen.open(access: .granted)
        let prepared = screen.prepare(area: nil, access: .granted, isAvailable: true)
        #expect(prepared)
        if cancel { screen.cancel() }
        #expect(screen.didStart(.started(isMicrophoneOn: !cancel), access: cancel ? .granted : .denied) == .discard)
        #expect(screen.countdown == nil)
        let id = screen.id
        let tick = screen.tick(id, at: .now + .seconds(600))
        #expect(!tick)
    }
}

@Test func recordingCountdownManualStopBeforeDelayedTickShowsFullElapsedTime() {
    var screen = ScreenRecording()
    screen.open(access: .granted)
    let prepared = screen.prepare(area: nil, access: .granted, isAvailable: true)
    #expect(prepared)
    let result = screen.didStart(
        .started(isMicrophoneOn: false),
        access: .granted,
        at: .now - .seconds(46)
    )
    #expect(result == .record)
    let stopped = screen.stop()
    #expect(stopped && screen.remaining == 0)
    #expect(RecordingCountdown.Limit.video.elapsed(remaining: screen.remaining) == 45)
    let again = screen.stop()
    #expect(!again)
}

@Test func discardingCaptureLeavesOtherDraftsAndQueuedCopiesAlone() throws {
    let fm = FileManager.default
    let folder = testFolder.appendingPathComponent(UUID().uuidString, isDirectory: true)
    let outbox = folder.appendingPathComponent("outbox", isDirectory: true)
    try fm.createDirectory(at: outbox, withIntermediateDirectories: true)
    defer { try? fm.removeItem(at: folder) }
    let capture = RecordingFile.capture(in: folder)
    let next = RecordingFile.capture(in: folder)
    let queued = outbox.appendingPathComponent(capture.lastPathComponent)
    let unrelated = folder.appendingPathComponent("capture.png")
    let data = Data("private".utf8)
    for file in [capture, next, queued, unrelated] { try data.write(to: file) }
    let link = RecordingFile.capture(in: folder)
    try fm.createSymbolicLink(at: link, withDestinationURL: next)
    for file in [capture, capture, queued, unrelated, link] {
        RecordingFile.discardDraft(file, in: folder)
    }
    #expect(!fm.fileExists(atPath: capture.path))
    for file in [next, queued, unrelated, link] { #expect(try Data(contentsOf: file) == data) }
}

@Test func recordedMovieCleanupIsConfinedToPrivateRegularFiles() throws {
    let fm = FileManager.default
    let folder = testFolder.appendingPathComponent(UUID().uuidString, isDirectory: true)
    let outbox = folder.appendingPathComponent("outbox", isDirectory: true)
    try fm.createDirectory(at: outbox, withIntermediateDirectories: true)
    defer { try? fm.removeItem(at: folder) }
    let movie = RecordingFile.movie(in: folder)
    let next = RecordingFile.movie(in: folder)
    let other = folder.appendingPathComponent("other.mp4")
    let queued = outbox.appendingPathComponent(movie.lastPathComponent)
    let invalidName = folder.appendingPathComponent("wink-video-invalid.mp4")
    #expect(movie != next)
    let data = Data("private".utf8)
    for file in [movie, next, other, queued, invalidName] { try data.write(to: file) }
    let link = RecordingFile.movie(in: folder)
    try fm.createSymbolicLink(at: link, withDestinationURL: other)
    let directory = RecordingFile.movie(in: folder)
    try fm.createDirectory(at: directory, withIntermediateDirectories: false)
    for file in [movie, movie, other, queued, invalidName, link, directory] {
        RecordingFile.discardMovie(file, in: folder)
    }
    #expect(!fm.fileExists(atPath: movie.path))
    for file in [next, other, queued, invalidName, link] { #expect(try Data(contentsOf: file) == data) }
    #expect(fm.fileExists(atPath: directory.path))
}

@Test func recordedMovieRejectsEmptyOrDamagedReplayKitOutput() async throws {
    let fm = FileManager.default
    let folder = testFolder.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try fm.createDirectory(at: folder, withIntermediateDirectories: false)
    defer { try? fm.removeItem(at: folder) }
    for bytes in [Data(), Data("not an MP4".utf8)] {
        let url = RecordingFile.movie(in: folder)
        try bytes.write(to: url)
        await #expect(throws: (any Error).self) { try await RecordingFile.finish(url, as: .video) }
        RecordingFile.discardMovie(url, in: folder)
        #expect(!fm.fileExists(atPath: url.path))
    }
}

/// Write the same AAC format as a voice note, without a microphone or a device.
private func syntheticNote(_ url: URL, seconds: Int) throws {
    let output = try AVAudioFile(
        forWriting: url,
        settings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44_100, AVNumberOfChannelsKey: 1,
            AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
        ]
    )
    let buffer = try #require(AVAudioPCMBuffer(pcmFormat: output.processingFormat, frameCapacity: 44_100))
    buffer.frameLength = buffer.frameCapacity
    let samples = try #require(buffer.floatChannelData?[0])
    for i in 0..<Int(buffer.frameLength) { samples[i] = Float(sin(Double(i) * .pi / 100) / 2) }
    for _ in 0..<seconds { try output.write(from: buffer) }
}

@Test func recordingFileKeepsShortAudioAndLimitsLongAACWithoutLeavingIntermediates() async throws {
    let fm = FileManager.default
    let folder = testFolder.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try fm.createDirectory(at: folder, withIntermediateDirectories: false)
    defer { try? fm.removeItem(at: folder) }
    let url = folder.appendingPathComponent("voice.m4a")
    try syntheticNote(url, seconds: 2)
    let original = try Data(contentsOf: url)
    let short = try await RecordingFile.finish(url, as: .voice)
    #expect(short > 1.9 && short < 2.1)
    #expect(try Data(contentsOf: url) == original)
    await #expect(throws: (any Error).self) { try await RecordingFile.finish(url, as: .video) }
    try fm.removeItem(at: url)
    try syntheticNote(url, seconds: 91)
    let long = try await RecordingFile.finish(url, as: .voice)
    #expect(long > 59.9 && long <= 60)
    let result = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    let actual = try await result.load(.duration)
    let tracks = try await result.loadTracks(withMediaType: .audio)
    #expect(actual.seconds == long && tracks.count == 1)
    #expect(try fm.contentsOfDirectory(atPath: folder.path) == ["voice.m4a"])
}
