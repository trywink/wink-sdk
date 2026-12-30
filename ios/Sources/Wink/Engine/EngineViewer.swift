#if os(macOS) && WINK_ENGINE_CLIENT
@preconcurrency import AVKit
import UniformTypeIdentifiers
import AppKit
import Foundation

/// AVFoundation requests ranges on its own serial queue.
///
/// Never materialize
/// plaintext playback files, including during cancellation or process termination.
private final class PreviewSource: NSObject, AVAssetResourceLoaderDelegate {
    let bytes: Data
    let type: UTType

    init(_ bytes: Data, video: Bool) {
        self.bytes = bytes
        self.type = video ? .mpeg4Movie : .mpeg4Audio
    }

    func resourceLoader(
        _ loader: AVAssetResourceLoader,
        shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest
    ) -> Bool {
        guard request.request.url?.scheme == "wink-preview" else { return false }
        if let info = request.contentInformationRequest {
            info.contentType = type.identifier
            info.contentLength = Int64(bytes.count)
            info.isByteRangeAccessSupported = true
        }
        if let data = request.dataRequest {
            let start = data.currentOffset
            guard start >= 0, start <= bytes.count, data.requestedLength >= 0 else { return false }
            let length =
                data.requestsAllDataToEndOfResource ? bytes.count - Int(start) : min(data.requestedLength, bytes.count - Int(start))
            data.respond(with: bytes[Int(start)..<(Int(start) + length)])
        }
        request.finishLoading()
        return true
    }
}

/// One local preview per client, associated with the window that received the gesture.
@MainActor
final class EngineViewer: NSObject, NSWindowDelegate {
    private var window: NSPanel?
    private var loading: Task<Void, Never>?
    private var reader: PreviewSource?
    private var completion: ((String) -> Void)?
    private var ticket = UUID()
    private var player: AVPlayer?
    private var monitor: Task<Void, Never>?

    private func hostWindow() -> NSWindow? {
        guard let app = NSApp, app.modalWindow == nil else { return nil }
        #if !WINK_ENGINE_LAB
        guard app.isActive else { return nil }
        #endif
        func eligible(_ host: NSWindow) -> Bool {
            host.isVisible && !host.isMiniaturized && host.attachedSheet == nil && host.parent == nil && !(host is NSPanel)
        }
        if let key = app.keyWindow, eligible(key) { return key }
        if let main = app.mainWindow, eligible(main) { return main }
        let visible = app.windows.filter { eligible($0) && $0.level == .normal && $0.canBecomeKey }
        return visible.count == 1 ? visible.first : nil
    }

    func open(_ input: Data, video: Bool, report: @escaping (String) -> Void) {
        guard window == nil, loading == nil else { return report("failed-busy") }
        guard input.count >= 12, input[4..<8].elementsEqual("ftyp".utf8) else { return report("failed-header") }
        guard let parent = hostWindow() else { return report("failed-parent") }
        let current = UUID()
        ticket = current
        completion = report
        let sourceBytes = PreviewSource(input, video: video)
        reader = sourceBytes
        loading = Task { [self, weak parent] in
            defer { if ticket == current { loading = nil } }
            do {
                try Task.checkCancellation()
                guard let url = URL(string: "wink-preview://local/" + current.uuidString + (video ? ".mp4" : ".m4a"))
                else { throw CocoaError(.fileReadInvalidFileName) }
                let asset = AVURLAsset(
                    url: url,
                    options: [AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue]
                )
                asset.resourceLoader.setDelegate(sourceBytes, queue: DispatchQueue(label: "dev.trywink.preview"))
                let tracks = try await asset.load(.tracks)
                guard !tracks.isEmpty, tracks.contains(where: { $0.mediaType == .video }) == video,
                    video || tracks.contains(where: { $0.mediaType == .audio }), try await asset.load(.isPlayable)
                else { throw CocoaError(.fileReadCorruptFile) }
                try Task.checkCancellation()
                guard let parent, hostWindow() === parent, parent.isVisible, parent.attachedSheet == nil, ticket == current
                else { throw CancellationError() }
                let view = AVPlayerView()
                let source = AVPlayerItem(asset: asset)
                let av = AVPlayer(playerItem: source)
                av.allowsExternalPlayback = false
                #if DEBUG && WINK_ENGINE_LAB
                av.isMuted = true
                av.volume = 0
                #endif
                view.player = av
                view.controlsStyle = .inline
                view.showsFullScreenToggleButton = false
                let bounds = parent.screen?.visibleFrame ?? parent.frame
                let width = min(video ? 720.0 : 440.0, bounds.width * 0.9)
                let height = min(video ? 405.0 : 140.0, bounds.height * 0.85)
                let panel = NSPanel(
                    contentRect: NSRect(x: 0, y: 0, width: width, height: height),
                    styleMask: [.titled, .closable, .resizable],
                    backing: .buffered,
                    defer: false
                )
                panel.isReleasedWhenClosed = false
                panel.title = video ? "Wink · Video" : "Wink · Voice note"
                panel.contentView = view
                panel.delegate = self
                let frame = parent.frame
                panel.setFrameOrigin(NSPoint(x: frame.midX - width / 2, y: frame.midY - height / 2))
                panel.setFrame(panel.constrainFrameRect(panel.frame, to: parent.screen), display: false)
                window = panel
                player = av
                parent.addChildWindow(panel, ordered: .above)
                guard ticket == current else { return }
                if NSApp.isActive { panel.makeKeyAndOrderFront(nil) } else { panel.orderFront(nil) }
                guard ticket == current else { return }
                av.play()
                report("opened")
                monitor = Task { [weak self, weak av, weak view] in
                    // A panel alone is not proof of playback. Emit once, after media time
                    // advances and the first video frame is ready for display.
                    for _ in 0..<120 {
                        do { try await Task.sleep(for: .milliseconds(50)) } catch { return }
                        guard let self, self.ticket == current, let av, let view else { return }
                        if av.status == .failed || av.currentItem?.status == .failed {
                            report("failed")
                            self.close()
                            return
                        }
                        if av.currentTime().seconds > 0.05, !video || view.isReadyForDisplay {
                            report("playing")
                            return
                        }
                    }
                    guard let self, self.ticket == current else { return }
                    report("failed-playback")
                    self.close()
                }
            } catch {
                if ticket == current {
                    reader = nil
                    completion = nil
                    report(error is CancellationError ? "failed-focus" : "failed-media")
                }
            }
        }
    }

    func windowWillClose(_ notification: Notification) {
        guard let panel = notification.object as? NSWindow, panel === window else { return }
        finish(closeWindow: false)
    }

    private var invalidate: (() -> Void)?

    /// Bind the gesture to the current period of activity, including time queued
    /// on the host's main thread before the first byte has been read.
    func observeFocus(_ invalidate: @escaping () -> Void) {
        self.invalidate = invalidate
        #if !WINK_ENGINE_LAB
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(resigned),
            name: NSApplication.didResignActiveNotification,
            object: NSApp
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(activated),
            name: NSApplication.didBecomeActiveNotification,
            object: NSApp
        )
        #endif
        invalidate()
    }

    func stopObserving() {
        NotificationCenter.default.removeObserver(self, name: NSApplication.didResignActiveNotification, object: NSApp)
        NotificationCenter.default.removeObserver(self, name: NSApplication.didBecomeActiveNotification, object: NSApp)
        invalidate = nil
    }

    @objc private func activated() { invalidate?() }

    @objc private func resigned() {
        invalidate?()
        close()
    }

    func close() { finish(closeWindow: true) }

    private func finish(closeWindow: Bool) {
        ticket = UUID()
        monitor?.cancel()
        monitor = nil
        loading?.cancel()
        loading = nil
        player?.pause()
        player?.replaceCurrentItem(with: nil)
        player = nil
        if let window {
            let parent = window.parent
            window.delegate = nil
            parent?.removeChildWindow(window)
            window.contentView = nil
            if closeWindow { window.close() }
            self.window = nil
            if NSApp.isActive, parent?.isVisible == true, NSApp.keyWindow == nil || NSApp.keyWindow === window { parent?.makeKey() }
        }
        reader = nil
        let report = completion
        completion = nil
        report?("closed")
    }
}
#endif
