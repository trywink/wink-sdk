import Combine
import Foundation
import Testing

@testable import Wink

private typealias Access = ScreenRecording.MicrophoneAccess

@Test func screenRecordingDefaultsOffForBothAreas() {
    for area: CGRect? in [nil, CGRect(x: 12, y: 30, width: 200, height: 100)] {
        for access in [Access.unavailable, .denied, .ask, .granted] {
            var screen = ScreenRecording()
            screen.open(access: access)
            #expect(!screen.isMicrophoneOn)
            #expect(screen.permissionRequest == nil)
            let prepared = screen.prepare(area: area, access: access, isAvailable: true)
            #expect(prepared)
            #expect(!screen.isMicrophoneOn)
            #expect(screen.area == area)
            #expect(screen.didStart(.started(isMicrophoneOn: false), access: access) == .record)
            let stopped = screen.stop()
            #expect(stopped)
            let stoppedAgain = screen.stop()
            #expect(!stoppedAgain)
        }
    }
}

@Test func screenRecordingConsentAppliesToOneVisit() {
    var screen = ScreenRecording()
    screen.open(access: .granted)
    #expect(screen.selectMicrophone(true, access: .granted) == nil)
    #expect(screen.isMicrophoneOn)
    screen.cancel()
    screen.open(access: .granted)
    #expect(!screen.isMicrophoneOn)
    _ = screen.selectMicrophone(true, access: .granted)
    _ = screen.selectMicrophone(false, access: .granted)
    let prepared = screen.prepare(area: nil, access: .granted, isAvailable: true)
    #expect(prepared)
    #expect(!screen.isMicrophoneOn)
}

@Test func screenRecordingCannotEnableWithoutSupport() {
    for access in [Access.denied, .unavailable] {
        var screen = ScreenRecording()
        screen.open(access: access)
        #expect(!screen.canSelectMicrophone)
        #expect(screen.selectMicrophone(true, access: access) == nil)
        #expect(!screen.isMicrophoneOn)
        screen.refresh(.granted)
        #expect(screen.canSelectMicrophone)
        #expect(!screen.isMicrophoneOn)
    }
}

@Test func screenRecordingWaitsForExplicitStartAfterPermission() throws {
    for area: CGRect? in [nil, CGRect(x: 5, y: 8, width: 50, height: 70)] {
        var screen = ScreenRecording()
        screen.open(access: .ask)
        _ = screen.selectMicrophone(true, access: .ask)
        let request = try #require(screen.permissionRequest)
        #expect(!screen.canSelectMicrophone)
        let unexpectedStart = screen.prepare(area: area, access: .granted, isAvailable: true)
        #expect(!unexpectedStart)
        screen.permissionResult(request, granted: true, access: .granted)
        #expect(screen.isMicrophoneOn)
        #expect(screen.phase == .picking)
        let prepared = screen.prepare(area: area, access: .granted, isAvailable: true)
        #expect(prepared)
        let duplicateStart = screen.prepare(area: nil, access: .granted, isAvailable: true)
        #expect(!duplicateStart)
        #expect(screen.area == area)
        #expect(screen.didStart(.started(isMicrophoneOn: true), access: .granted) == .record)
        screen.refresh(.unavailable)
        #expect(screen.phase == .recording)
        #expect(screen.isMicrophoneOn)
    }
}

@Test func screenRecordingDenialKeepsPickerOpen() throws {
    var screen = ScreenRecording()
    screen.open(access: .ask)
    _ = screen.selectMicrophone(true, access: .ask)
    let request = try #require(screen.permissionRequest)
    screen.permissionResult(request, granted: false, access: .denied)
    #expect(screen.canStart)
    #expect(screen.access == .denied)
    #expect(!screen.isMicrophoneOn)
    #expect(!screen.canSelectMicrophone)
    let prepared = screen.prepare(area: nil, access: .denied, isAvailable: true)
    #expect(prepared)
}

@Test func screenRecordingIgnoresOldPermissionResponses() throws {
    var screen = ScreenRecording()
    screen.open(access: .ask)
    _ = screen.selectMicrophone(true, access: .ask)
    let cancelled = try #require(screen.permissionRequest)
    screen.cancel()
    screen.open(access: .ask)
    _ = screen.selectMicrophone(true, access: .ask)
    let lost = try #require(screen.permissionRequest)
    screen.refresh(.unavailable)
    screen.refresh(.ask)
    _ = screen.selectMicrophone(true, access: .ask)
    let current = try #require(screen.permissionRequest)
    screen.permissionResult(cancelled, granted: true, access: .granted)
    screen.permissionResult(lost, granted: true, access: .granted)
    #expect(!screen.isMicrophoneOn)
    #expect(screen.permissionRequest == current)
    screen.permissionResult(current, granted: true, access: .granted)
    #expect(screen.isMicrophoneOn)
}

@Test func screenRecordingRechecksBeforeReplayKit() {
    for access in [Access.denied, .unavailable, .ask] {
        var screen = ScreenRecording()
        screen.open(access: .granted)
        _ = screen.selectMicrophone(true, access: .granted)
        let unexpectedStart = screen.prepare(area: nil, access: access, isAvailable: true)
        #expect(!unexpectedStart)
        #expect(screen.phase == .picking)
        #expect(!screen.isMicrophoneOn)
        #expect(screen.notice == .microphoneOff)
        screen.refresh(.granted)
        #expect(!screen.isMicrophoneOn)
    }
}

@Test func screenRecordingAbortsUnwantedStarts() {
    for cancel in [true, false] {
        var screen = ScreenRecording()
        screen.open(access: .granted)
        _ = screen.selectMicrophone(true, access: .granted)
        let prepared = screen.prepare(area: nil, access: .granted, isAvailable: true)
        #expect(prepared)
        if cancel { screen.cancel() } else { screen.refresh(.unavailable) }
        screen.open(access: .granted)
        #expect(screen.phase == .cancelled)
        #expect(screen.didStart(.started(isMicrophoneOn: true), access: .granted) == .discard)
        #expect(screen.countdown == nil)
        #expect(screen.phase == .stopping)
        #expect((screen.notice == nil) == cancel)
        #expect(screen.didStart(.started(isMicrophoneOn: true), access: .granted) == .stale)
    }
}

@Test func screenRecordingRejectsUnexpectedMicrophoneModes() {
    for enabled in [true, false] {
        var screen = ScreenRecording()
        screen.open(access: .granted)
        _ = screen.selectMicrophone(enabled, access: .granted)
        let prepared = screen.prepare(area: nil, access: .granted, isAvailable: true)
        #expect(prepared)
        #expect(screen.didStart(.started(isMicrophoneOn: !enabled), access: .denied) == .discard)
        #expect(!screen.isMicrophoneOn)
        #expect(screen.notice == .startFailed)
    }
}

@Test func screenRecordingUnavailableOrDeclinedDoesNotReuseConsent() {
    var screen = ScreenRecording()
    screen.open(access: .granted)
    _ = screen.selectMicrophone(true, access: .granted)
    let unexpectedStart = screen.prepare(area: nil, access: .granted, isAvailable: false)
    #expect(!unexpectedStart)
    #expect(screen.notice == .startFailed)
    #expect(!screen.isMicrophoneOn)
    _ = screen.selectMicrophone(true, access: .granted)
    let prepared = screen.prepare(area: nil, access: .granted, isAvailable: true)
    #expect(prepared)
    #expect(screen.didStart(.declined, access: .granted) == .close)
    #expect(screen.phase == .idle)
    #expect(!screen.isMicrophoneOn)
}

@Test func screenRecordingRevocationAfterLossOfVoiceSupport() {
    var screen = ScreenRecording()
    screen.open(access: .granted)
    _ = screen.selectMicrophone(true, access: .granted)
    let prepared = screen.prepare(area: nil, access: .granted, isAvailable: true)
    #expect(prepared)
    #expect(screen.didStart(.started(isMicrophoneOn: true), access: .granted) == .record)

    let noVoice = ScreenRecording.Support(hasVoice: false, isRevoked: false)
    let revoked = ScreenRecording.Support(hasVoice: false, isRevoked: true)
    #expect(noVoice != revoked)
    #expect(!ScreenRecording.Support(hasVoice: true, isRevoked: true).isOffered)
    #expect(screen.microphoneAction(support: noVoice, hasPermission: true, hasInput: true, isOn: true) == .keep)
    #expect(screen.microphoneAction(support: revoked, hasPermission: true, hasInput: true, isOn: true) == .stop)
    #expect(screen.microphoneAction(support: noVoice, hasPermission: false, hasInput: true, isOn: true) == .stop)
    #expect(screen.microphoneAction(support: noVoice, hasPermission: true, hasInput: false, isOn: true) == .stop)
    #expect(screen.microphoneAction(support: noVoice, hasPermission: true, hasInput: true, isOn: false) == .stop)
}

@Test func screenRecordingCannotTurnOnTheMicrophoneDuringCapture() {
    var screen = ScreenRecording()
    screen.open(access: .granted)
    let prepared = screen.prepare(area: nil, access: .granted, isAvailable: true)
    #expect(prepared)
    #expect(screen.didStart(.started(isMicrophoneOn: false), access: .granted) == .record)
    let support = ScreenRecording.Support(hasVoice: true, isRevoked: false)
    #expect(screen.microphoneAction(support: support, hasPermission: true, hasInput: true, isOn: true) == .discard)
    #expect(
        screen.microphoneAction(support: .init(hasVoice: false, isRevoked: true), hasPermission: false, hasInput: false, isOn: false)
            == .keep
    )
}

@Test func screenRecordingRevocationIsPublishedWhenVoiceIsAlreadyOff() {
    final class Host {
        @Published var handles = RelayHandles(voice: true)
        @Published var revoked = false
    }
    let host = Host()
    var delivered = [ScreenRecording.Support]()
    let subscription = ScreenRecording.Support.changes(handles: host.$handles, isRevoked: host.$revoked)
        .sink { delivered.append($0) }
    withExtendedLifetime(subscription) {
        host.handles = RelayHandles(voice: false)
        host.revoked = true
        host.revoked = true
        host.revoked = false
        host.handles = RelayHandles(voice: true)
    }
    #expect(
        delivered == [
            .init(hasVoice: false, isRevoked: false), .init(hasVoice: false, isRevoked: true),
            .init(hasVoice: false, isRevoked: false), .init(hasVoice: true, isRevoked: false),
        ]
    )
}

@Test func screenRecordingInputMonitorRemembersAnUnexpectedInputUntilStop() {
    let current = ScreenRecording.InputMonitor()
    let observation = current
    #expect(!current.hasUnexpectedInput)
    observation.noteUnexpectedInput()
    #expect(current.hasUnexpectedInput)
    let next = ScreenRecording.InputMonitor()
    #expect(!next.hasUnexpectedInput)
}

@Test func systemPickerSelectsInputOnlyAtStartOfThisMovie() {
    for initial in [Access.ask, .granted] {
        var s = ScreenRecording()
        s.open(access: initial)
        let prepared = s.prepare(area: nil, access: initial, isAvailable: true)
        #expect(prepared)
        #expect(!s.isMicrophoneOn)
        #expect(s.didStart(.started(isMicrophoneOn: true), access: .granted) == .record)
        #expect(s.isMicrophoneOn)
        let didStop = s.stop()
        #expect(didStop)
        s = ScreenRecording()
        s.open(access: .granted)
        let nextPrepared = s.prepare(area: nil, access: .granted, isAvailable: true)
        #expect(nextPrepared)
        #expect(s.didStart(.started(isMicrophoneOn: false), access: .granted) == .record)
        #expect(!s.isMicrophoneOn)
        #expect(s.didStart(.started(isMicrophoneOn: true), access: .granted) == .stale)
        #expect(!s.isMicrophoneOn)
    }
}

@Test func systemPickerRejectsCancelledOrUnavailableInput() {
    for access in [Access.ask, .denied, .unavailable] {
        var s = ScreenRecording()
        s.open(access: .granted)
        let prepared = s.prepare(area: nil, access: .granted, isAvailable: true)
        #expect(prepared)
        #expect(s.didStart(.started(isMicrophoneOn: true), access: access) == .discard)
        #expect(!s.isMicrophoneOn)
    }
    var s = ScreenRecording()
    s.open(access: .granted)
    let prepared = s.prepare(area: nil, access: .granted, isAvailable: true)
    #expect(prepared)
    s.cancel()
    #expect(s.didStart(.started(isMicrophoneOn: true), access: .granted) == .discard)
    #expect(!s.isMicrophoneOn)
    s = ScreenRecording()
    s.open(access: .granted)
    let afterCancel = s.prepare(area: nil, access: .granted, isAvailable: true)
    #expect(afterCancel)
    #expect(s.didStart(.declined, access: .granted) == .close)
    #expect(s.phase == .idle)
}

@Test func successiveMoviesWithoutSystemPromptUseOnlyCurrentInput() {
    for area: CGRect? in [nil, CGRect(x: 12, y: 30, width: 200, height: 100)] {
        var s = ScreenRecording()
        for requested in [true, false, true, true, false] {
            s.open(access: .granted)
            #expect(!s.isMicrophoneOn)
            if requested { _ = s.selectMicrophone(true, access: .granted) }
            let prepared = s.prepare(area: area, access: .granted, isAvailable: true)
            #expect(prepared)
            // With no new dialog ReplayKit uses the input configured before start.
            let configured = s.isMicrophoneOn
            #expect(configured == requested)
            let result = s.didStart(
                .started(isMicrophoneOn: configured),
                access: .granted
            )
            #expect(result == .record)
            #expect(s.isMicrophoneOn == requested)
            #expect(s.area == area)
            let stopped = s.stop()
            #expect(stopped)
            s = ScreenRecording()
        }
    }
}

@Test func systemCanChooseScreenOnlyAfterMicrophoneWasSelected() {
    for access in [Access.granted, .denied, .unavailable, .ask] {
        var s = ScreenRecording()
        s.open(access: .granted)
        _ = s.selectMicrophone(true, access: .granted)
        let prepared = s.prepare(area: nil, access: .granted, isAvailable: true)
        #expect(prepared)
        #expect(s.isMicrophoneOn)
        let result = s.didStart(
            .started(isMicrophoneOn: false),
            access: access
        )
        #expect(result == (access == .granted ? .record : .discard))
        #expect(!s.isMicrophoneOn)
    }
}

@Test func systemInputRequestsVoiceOnEachTapAndAllowsSilentFallback() throws {
    for access in [Access.granted, .denied, .unavailable, .ask] {
        var s = ScreenRecording()
        s.open(access: access)
        #expect(!s.isMicrophoneOn && s.permissionRequest == nil)
        let request = s.requestSystemInput(access: access)
        if access == .ask {
            let id = try #require(request)
            let duplicate = s.requestSystemInput(access: .ask)
            #expect(duplicate == nil && s.permissionRequest == id && !s.canStart)
            s.permissionResult(id, granted: true, access: .granted)
        } else {
            #expect(request == nil)
        }
        #expect(s.isMicrophoneOn == (access == .granted || access == .ask))
        #expect(s.canStart)
    }
}

@Test func systemInputDenialStartsSilentRegardlessOfForegroundOrder() throws {
    for foregroundFirst in [true, false] {
        var s = ScreenRecording()
        s.open(access: .ask)
        let token = s.requestSystemInput(access: .ask)
        let id = try #require(token)
        if foregroundFirst { s.refresh(.denied) }
        #expect(s.permissionRequest == id && !s.canStart)
        s.permissionResult(id, granted: false, access: .denied)
        if !foregroundFirst { s.refresh(.denied) }
        #expect(!s.isMicrophoneOn && s.canStart)
        let prepared = s.prepare(area: nil, access: .denied, isAvailable: true)
        #expect(prepared)
        let result = s.didStart(.started(isMicrophoneOn: false), access: .denied)
        #expect(result == .record && !s.isMicrophoneOn)
    }
}
