#if os(macOS) && WINK_ENGINE_CLIENT
import Foundation
import AppKit
import CoreText
import ImageIO
import UniformTypeIdentifiers
import Darwin
import CryptoKit
import Synchronization
import WinkSealed
import WinkProtocol

/// Draw a single fallback grapheme at the destination pixel density.
@_cdecl("wink_client_glyph")
public func winkClientGlyph(
    _ text: UnsafePointer<CChar>?,
    _ size: Int32,
    _ rgba: UnsafeMutablePointer<UInt8>?,
    _ capacity: Int32
) -> Int32 {
    guard (8...256).contains(size), let rgba, capacity >= size * size * 4,
        let value = string(text, 256), value.count == 1,
        !value.unicodeScalars.contains(where: { $0.properties.generalCategory == .control }),
        let color = CGColorSpace(name: CGColorSpace.sRGB)
    else { return 0 }
    let pixels = Int(size)
    let side = CGFloat(pixels)
    let format = CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
    guard
        let context = CGContext(
            data: rgba,
            width: pixels,
            height: pixels,
            bitsPerComponent: 8,
            bytesPerRow: pixels * 4,
            space: color,
            bitmapInfo: format
        )
    else { return 0 }
    context.clear(CGRect(x: 0, y: 0, width: side, height: side))
    let font = CTFontCreateWithName("Helvetica" as CFString, side * 0.84, nil)
    let attrs: [NSAttributedString.Key: Any] = [
        NSAttributedString.Key(kCTFontAttributeName as String): font,
        NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 1, alpha: 1),
    ]
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: value, attributes: attrs))
    guard let runs = CTLineGetGlyphRuns(line) as? [CTRun], !runs.isEmpty else { return 0 }
    for run in runs {
        let count = CTRunGetGlyphCount(run)
        var glyphs = [CGGlyph](repeating: 0, count: count)
        CTRunGetGlyphs(run, CFRange(location: 0, length: count), &glyphs)
        guard !glyphs.contains(0) else { return 0 }
    }
    let bounds = CTLineGetImageBounds(line, context)
    guard !bounds.isEmpty, !bounds.isInfinite, !bounds.isNull else { return 0 }
    let scale = min(1, (side - 2) / max(bounds.width, bounds.height))
    context.translateBy(x: side / 2, y: side / 2)
    context.scaleBy(x: scale, y: scale)
    context.textPosition = CGPoint(x: -bounds.midX, y: -bounds.midY)
    CTLineDraw(line, context)
    context.flush()
    var visible = false
    for y in 0..<pixels {
        for x in 0..<pixels {
            let offset = (y * pixels + x) * 4
            let alpha = Int(rgba[offset + 3])
            if alpha > 0 {
                visible = true
                for c in 0..<3 {
                    rgba[offset + c] = UInt8(clamping: (Int(rgba[offset + c]) * 255 + alpha / 2) / alpha)
                }
            }
        }
    }
    for y in 0..<(pixels / 2) {
        for x in 0..<pixels {
            let offset = (y * pixels + x) * 4
            let other = ((pixels - y - 1) * pixels + x) * 4
            for c in 0..<4 {
                let top = rgba[offset + c]
                rgba[offset + c] = rgba[other + c]
                rgba[other + c] = top
            }
        }
    }
    return visible ? 1 : 0
}

private struct Mail {
    var generation: UUID?
    var drafts = EngineDraftArchive()
    var events = [Data]()
    var pending = 0
    var refill = false
    var thumb: Data?
    var thumbNotice: Data?
    var thumbSerial: UInt64 = 0
    var thumbPending = false

    mutating func clearThumbnail() {
        if let thumbNotice { events.removeAll { $0 == thumbNotice } }
        thumbNotice = nil
        thumb = nil
        thumbPending = false
    }

    var image: Data?
    var notice: Data?
    var closingPreview = false
    var previewSerial: UInt64 = 0
    var focus: UUID?

    mutating func clearImage() {
        if let notice { events.removeAll { $0 == notice } }
        notice = nil
        image = nil
    }
}
private let mail = Mutex(Mail())
private func string(_ pointer: UnsafePointer<CChar>?, _ limit: Int) -> String? {
    guard let pointer else { return nil }
    let count = strnlen(pointer, limit + 1)
    guard count <= limit else { return nil }
    return String(bytes: UnsafeRawBufferPointer(start: pointer, count: count), encoding: .utf8)
}

private func command(_ action: @escaping @MainActor @Sendable (EngineClient) -> Void) -> Int32 {
    enqueue(preview: false) { client, _ in action(client) }
}

private func enqueue(preview: Bool, _ action: @escaping @MainActor @Sendable (EngineClient, String) -> Void) -> Int32 {
    mail.withLock { box in
        guard let id = box.generation, box.pending < 8, box.events.count < 488 else { return 0 }
        let focus = box.focus
        if preview {
            guard focus != nil, box.previewSerial < UInt64.max else { return 0 }
            box.previewSerial += 1
            box.closingPreview = false
        }
        let number = preview ? String(box.previewSerial) : ""
        box.pending += 1
        DispatchQueue.main.async {
            guard
                mail.withLock({ box in
                    box.pending -= 1
                    return box.generation == id
                })
            else { return }
            if preview && mail.withLock({ $0.focus != focus }) {
                EngineClient.emit(id, "preview", "closed", "", number)
                return
            }
            if let client = EngineClient.current, client.id == id { action(client, number) } else { EngineClient.emit(id, "error", "open") }
        }
        return 1
    }
}

/// Opens one local profile for the supplied origin and reports status through polling.
@_cdecl("wink_client_open")
public func engineOpen(_ path: UnsafePointer<CChar>?, _ address: UnsafePointer<CChar>?) -> Int32 {
    guard let path = string(path, 4096), path.hasPrefix("/"), path.count > 1,
        let address = string(address, 1024), RelayOrigin.canonical(address) == address,
        address.hasPrefix("https://") || address.hasPrefix("http://127.0.0.1:")
    else { return 0 }
    #if DEBUG && WINK_ENGINE_LAB
    guard address.hasPrefix("http://127.0.0.1:") else { return 0 }
    #else
    guard address.hasPrefix("https://") else { return 0 }
    #endif
    return mail.withLock { box in
        guard box.generation == nil else { return 0 }
        let id = UUID()
        box.generation = id
        box.previewSerial = 0
        box.thumbSerial = 0
        DispatchQueue.main.async {
            guard mail.withLock({ $0.generation == id }) else { return }
            EngineClient.start(id, URL(fileURLWithPath: path, isDirectory: true), address)
        }
        return 1
    }
}

/// Begins pairing and requests number comparison before approval.
@_cdecl("wink_client_pair")
public func enginePair(_ code: UnsafePointer<CChar>?, _ name: UnsafePointer<CChar>?) -> Int32 {
    guard let code = string(code, 16384), let name = string(name, 128), !name.isEmpty else { return 0 }
    return command { $0.pair(code, name) }
}

/// Answers only the outstanding comparison with the matching attempt identifier.
@_cdecl("wink_client_confirm")
public func engineConfirm(_ attempt: UnsafePointer<CChar>?, _ approved: Int32) -> Int32 {
    guard let attempt = string(attempt, 36), approved == 0 || approved == 1 else { return 0 }
    return command { $0.confirm(attempt, approved == 1) }
}

/// Requests a device name change against the last observed revision.
@_cdecl("wink_client_alias")
public func engineAlias(_ name: UnsafePointer<CChar>?, _ revision: Int64) -> Int32 {
    guard revision >= 0, let raw = string(name, 1024) else { return 0 }
    let alias = raw.precomposedStringWithCanonicalMapping.trimmingCharacters(in: .whitespacesAndNewlines)
    guard alias.unicodeScalars.count <= 48, alias.rangeOfCharacter(from: .newlines.union(.controlCharacters)) == nil
    else { return 0 }
    return command { $0.rename(alias, Int(revision)) }
}

/// Starts the same text-only diagnostic as the iOS connections sheet.
@_cdecl("wink_client_echo")
public func engineEcho() -> Int32 { command { $0.testEcho() } }

/// Requests an explicit refresh of the current connection.
@_cdecl("wink_client_refresh")
public func engineRefresh() -> Int32 { command { $0.refresh() } }

/// Replace the host context for future instructions, preserving queued drafts and retries.
@_cdecl("wink_client_screen")
public func engineScreen(_ defaults: UnsafePointer<CChar>?, _ screen: UnsafePointer<CChar>?) -> Int32 {
    func object(_ value: UnsafePointer<CChar>?) -> [String: String]? {
        guard let json = string(value, 65536) else { return nil }
        return try? JSONDecoder().decode([String: String].self, from: Data(json.utf8))
    }
    guard let base = object(defaults), let fields = object(screen) else { return 0 }
    let merged = base.merging(fields) { _, value in value }
    return command { $0.context = merged.isEmpty ? nil : merged }
}

/// Queues text and an optional in-memory PNG for sealed delivery.
@_cdecl("wink_client_send")
public func engineSend(_ text: UnsafePointer<CChar>?, _ png: UnsafePointer<UInt8>?, _ size: Int32) -> Int32 {
    guard let text = string(text, 16384), (0...5_000_000).contains(size), (png == nil) == (size == 0) else { return 0 }
    let data = png.map { Data(bytes: $0, count: Int(size)) }
    if let data, !data.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]) { return 0 }
    return command { $0.send(text, data) }
}

/// Queues text with one encoded audio or video attachment.
@_cdecl("wink_client_media")
public func engineMedia(_ text: UnsafePointer<CChar>?, _ bytes: UnsafePointer<UInt8>?, _ count: Int32, _ kind: Int32) -> Int32 {
    guard let text = string(text, 16384), let bytes, kind == 1 || kind == 2,
        count > 0, count <= (kind == 1 ? RelayPolicy.bootstrap.audio : RelayPolicy.bootstrap.video)
    else { return 0 }
    let data = Data(bytes: bytes, count: Int(count))
    return command { $0.submitMedia(nil, text, "", data, kind, nil) }
}

/// Adds an in-memory capture, voice note or recording to a conversation.
@_cdecl("wink_client_reply_media")
public func engineReplyMedia(
    _ target: UnsafePointer<CChar>?,
    _ text: UnsafePointer<CChar>?,
    _ question: UnsafePointer<CChar>?,
    _ bytes: UnsafePointer<UInt8>?,
    _ count: Int32,
    _ kind: Int32
) -> Int32 {
    guard let target = string(target, 64), WinkProtocol.isValidID(target),
        let text = string(text, 16384), let question = string(question, 64),
        question.isEmpty || WinkProtocol.isValidID(question), let bytes, (0...2).contains(kind),
        count > 0, count <= (kind == 0 ? 5_000_000 : kind == 1 ? RelayPolicy.bootstrap.audio : RelayPolicy.bootstrap.video)
    else { return 0 }
    let data = Data(bytes: bytes, count: Int(count))
    if kind == 0, !data.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]) { return 0 }
    return command { $0.submitMedia(target, text, question, data, kind, nil) }
}

/// Queue the two files as a single instruction in the same order as the iOS card.
@_cdecl("wink_client_capture_voice")
public func engineCaptureVoice(
    _ text: UnsafePointer<CChar>?,
    _ capture: UnsafePointer<UInt8>?,
    _ count: Int32,
    _ kind: Int32,
    _ audio: UnsafePointer<UInt8>?,
    _ audioCount: Int32
) -> Int32 {
    engineReplyCaptureVoice(nil, text, nil, capture, count, kind, audio, audioCount)
}

/// Add a narrated capture to an existing conversation, or create a root when both identifiers are absent.
@_cdecl("wink_client_reply_capture_voice")
public func engineReplyCaptureVoice(
    _ target: UnsafePointer<CChar>?,
    _ text: UnsafePointer<CChar>?,
    _ question: UnsafePointer<CChar>?,
    _ capture: UnsafePointer<UInt8>?,
    _ count: Int32,
    _ kind: Int32,
    _ audio: UnsafePointer<UInt8>?,
    _ audioCount: Int32
) -> Int32 {
    guard let text = string(text, 16384), let capture, let audio, kind == 0 || kind == 2,
        count > 0, count <= (kind == 0 ? 5_000_000 : RelayPolicy.bootstrap.video),
        audioCount > 0, audioCount <= RelayPolicy.bootstrap.audio
    else { return 0 }
    let thread = string(target, 128)
    let answer = string(question, 128)
    if target != nil || question != nil {
        guard let thread, WinkProtocol.isValidID(thread), let answer, answer.isEmpty || WinkProtocol.isValidID(answer) else { return 0 }
    }
    let data = Data(bytes: capture, count: Int(count))
    if kind == 0, !data.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]) { return 0 }
    let voice = Data(bytes: audio, count: Int(audioCount))
    return command { $0.submitMedia(thread, text, answer ?? "", data, kind, voice) }
}

/// Suspend transport while the application is hidden, retaining all pending instructions.
@_cdecl("wink_client_active")
public func engineActive(_ active: Int32) -> Int32 {
    guard active == 0 || active == 1 else { return 0 }
    return command { $0.setActive(active == 1) }
}

/// Plays a local draft or a retained attachment without accepting a path or URL.
@_cdecl("wink_client_preview")
public func enginePreview(_ target: UnsafePointer<CChar>?, _ bytes: UnsafePointer<UInt8>?, _ count: Int32, _ kind: Int32) -> Int32 {
    guard let target = string(target, 64), (0...2).contains(kind), kind != 0 || !target.isEmpty,
        count >= 0, count <= (kind == 1 ? RelayPolicy.bootstrap.audio : RelayPolicy.bootstrap.video),
        target.isEmpty ? bytes != nil && count > 0 : WinkProtocol.isValidID(target) && bytes == nil && count == 0
    else { return 0 }
    let data = bytes.map { Data(bytes: $0, count: Int(count)) }
    return enqueue(preview: true) { $0.preview(target, data, kind, $1) }
}

/// Load one local capture for the visible conversation without opening a preview.
@_cdecl("wink_client_thumbnail")
public func engineThumbnail(_ target: UnsafePointer<CChar>?, _ size: Int32) -> Int32 {
    guard let target = string(target, 64), WinkProtocol.isValidID(target), (56...224).contains(size) else { return 0 }
    return mail.withLock { box in
        guard let id = box.generation, let focus = box.focus, !box.thumbPending, box.thumb == nil,
            box.thumbSerial < UInt64.max, box.events.count < 488
        else { return 0 }
        box.thumbSerial += 1
        box.thumbPending = true
        let serial = box.thumbSerial
        DispatchQueue.main.async {
            guard let client = EngineClient.current, client.id == id,
                mail.withLock({ $0.generation == id && $0.focus == focus && $0.thumbPending && $0.thumbSerial == serial })
            else { return }
            client.thumbnail(target, Int(size), serial, focus)
        }
        return 1
    }
}

/// Read the thumbnail once while allowing non-consuming size probes.
@_cdecl("wink_client_thumbnail_read")
public func engineThumbnailRead(_ buffer: UnsafeMutablePointer<UInt8>?, _ capacity: Int32) -> Int32 {
    mail.withLock { box in
        guard box.thumbNotice == nil, let bytes = box.thumb else { return 0 }
        let count = Int32(bytes.count)
        guard let buffer, capacity >= count else { return -count }
        bytes.copyBytes(to: buffer, count: bytes.count)
        box.clearThumbnail()
        return count
    }
}

/// Copies the pending local PNG once, retaining it if the destination is too small.
@_cdecl("wink_client_image")
public func engineImage(_ buffer: UnsafeMutablePointer<UInt8>?, _ capacity: Int32) -> Int32 {
    mail.withLock { box in
        guard box.notice == nil, let image = box.image else { return 0 }
        let count = Int32(image.count)
        guard let buffer, capacity >= count else { return -count }
        image.copyBytes(to: buffer, count: image.count)
        box.clearImage()
        return count
    }
}

/// Dismisses a local preview, including one still loading.
@_cdecl("wink_client_preview_close")
public func enginePreviewClose() -> Int32 {
    mail.withLock { box in
        guard let id = box.generation else { return 0 }
        if box.closingPreview { return 1 }
        box.closingPreview = true
        DispatchQueue.main.async {
            guard
                mail.withLock({ box in
                    guard box.generation == id else { return false }
                    box.closingPreview = false
                    return true
                })
            else { return }
            if let client = EngineClient.current, client.id == id { client.endPreview() }
        }
        return 1
    }
}

/// Submits a reply, edit, retry or cancellation for a known task.
@_cdecl("wink_client_action")
public func engineAction(
    _ action: UnsafePointer<CChar>?,
    _ target: UnsafePointer<CChar>?,
    _ text: UnsafePointer<CChar>?,
    _ question: UnsafePointer<CChar>?,
    _ option: Int32
) -> Int32 {
    guard let action = string(action, 16), ["reply", "rewrite", "retry", "cancel"].contains(action),
        let target = string(target, 64), WinkProtocol.isValidID(target),
        let text = string(text, 16384), let question = string(question, 64),
        question.isEmpty || WinkProtocol.isValidID(question),
        (-1..<8).contains(option), option < 0 || !question.isEmpty,
        action == "reply" || question.isEmpty,
        ["rewrite", "reply"].contains(action) ? !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty : text.isEmpty
    else { return 0 }
    return command { $0.action(action, target, text, question, Int(option)) }
}

/// Local drafts stay outside the delivery queue.
private struct EngineDraftArchive {
    static let limit = 64 * 1024 * 1024
    var file: URL?
    var loaded = false

    mutating func read(_ buffer: UnsafeMutablePointer<UInt8>?, _ capacity: Int32) -> Int32 {
        guard let file, capacity >= 0 else { return -1 }
        loaded = false
        do {
            var fresh = file
            fresh.removeAllCachedResourceValues()
            let info = try fresh.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
            guard info.isRegularFile == true, info.isSymbolicLink == false, let size = info.fileSize,
                (1...Self.limit).contains(size)
            else { return -1 }
            guard let buffer else { return capacity == 0 ? Int32(size) : -1 }
            guard capacity >= size else { return -1 }
            let data = try Data(contentsOf: file, options: .mappedIfSafe)
            guard data.count == size else { return -1 }
            data.copyBytes(to: buffer, count: size)
            loaded = true
            return Int32(size)
        } catch CocoaError.fileReadNoSuchFile {
            loaded = true
            return 0
        } catch { return -1 }
    }

    func write(_ bytes: UnsafePointer<UInt8>?, _ count: Int32) -> Int32 {
        guard loaded, let file, (0...Self.limit).contains(Int(count)) else { return 0 }
        do {
            if count == 0 {
                if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
            } else {
                guard let bytes else { return 0 }
                try Data(bytes: bytes, count: Int(count)).write(to: file, options: .winkAtomic)
            }
            return 1
        } catch { return 0 }
    }
}

/// Reads the local archive or queries its byte count.
@_cdecl("wink_client_drafts_read")
public func engineDraftsRead(_ buffer: UnsafeMutablePointer<UInt8>?, _ capacity: Int32) -> Int32 {
    mail.withLock { $0.drafts.read(buffer, capacity) }
}

/// Atomically replaces the local archive after a successful read.
@_cdecl("wink_client_drafts_write")
public func engineDraftsWrite(_ bytes: UnsafePointer<UInt8>?, _ count: Int32) -> Int32 {
    mail.withLock { $0.drafts.write(bytes, count) }
}

/// Reads one local event, retaining it if the output buffer is too small.
@_cdecl("wink_client_poll")
public func enginePoll(_ buffer: UnsafeMutablePointer<CChar>?, _ capacity: Int32) -> Int32 {
    mail.withLock { box in
        guard let data = box.events.first else { return 0 }
        let required = Int32(data.count + 1)
        guard let buffer, capacity >= required else { return -required }
        data.copyBytes(to: UnsafeMutableRawBufferPointer(start: buffer, count: data.count))
        buffer[data.count] = 0
        if box.notice == data { box.notice = nil }
        if box.thumbNotice == data { box.thumbNotice = nil }
        box.events.removeFirst()
        if box.refill, box.events.count <= 192, let generation = box.generation {
            box.refill = false
            DispatchQueue.main.async {
                if let client = EngineClient.current, client.id == generation { client.update() }
            }
        }
        return required
    }
}

/// Closes the current client and cancels pending pairing confirmation.
@_cdecl("wink_client_close")
public func engineClose() {
    mail.withLock { box in
        guard let id = box.generation else { return }
        box.generation = nil
        box.drafts = EngineDraftArchive()
        box.focus = nil
        box.closingPreview = false
        box.clearImage()
        box.clearThumbnail()
        box.events.removeAll()
        box.refill = false
        DispatchQueue.main.async {
            if let client = EngineClient.current, client.id == id { client.close() }
        }
    }
}

@MainActor
private final class EngineClient {
    static var current: EngineClient?
    static var closing: Task<Void, Never>?
    static func start(_ id: UUID, _ root: URL, _ origin: String) {
        if let closing {
            Task {
                await closing.value
                if mail.withLock({ $0.generation == id }) { start(id, root, origin) }
            }
            return
        }
        do {
            let client = try EngineClient(id, root, origin)
            current = client
            client.viewer.observeFocus {
                mail.withLock { box in
                    guard box.generation == id else { return }
                    box.focus = UUID()
                    box.clearImage()
                    box.clearThumbnail()
                }
            }
            client.snapshot()
            if client.pairing {
                // Resume only an interrupted pairing. Ordinary cold opens stay local.
                client.operation = Task {
                    defer {
                        client.operation = nil
                        client.pairing = false
                        client.snapshot()
                    }
                    guard !Task.isCancelled else { return }
                    _ = await client.courier.connectedTransport()
                    do {
                        try await client.courier.relay?.snapshot()
                        await client.awaitCertificate()
                        if client.courier.pairing == .paired { client.completeTransition() }
                    } catch { client.error("refresh") }
                }
            } else if client.status != "revoked", client.courier.hasDeliveryWork {
                client.operation = Task {
                    defer {
                        client.operation = nil
                        client.snapshot()
                    }
                    await client.courier.resumeDelivery()
                }
            }
        } catch { emit(id, "error", "open") }
    }

    static func emit(
        _ generation: UUID,
        _ type: String,
        _ state: String,
        _ id: String = "",
        _ text: String = "",
        extra: [String: String] = [:]
    ) {
        let fields = ["type": type, "state": state, "id": id, "text": text].merging(extra) { first, _ in first }
        guard let data = try? JSONEncoder().encode(fields) else { return }
        mail.withLock { box in
            guard box.generation == generation else { return }
            // Delivery events are replayable from disk. Command acknowledgements
            // and comparison requests retain priority even while replay pauses.
            if type == "status", box.events.count >= 500 {
                box.refill = true
                return
            }
            box.events.append(data)
        }
    }

    let id: UUID
    let origin: String
    let link: URL
    let viewer = EngineViewer()
    let courier: Courier
    var keys = RelayKeys.keychain
    var operation: Task<Void, Never>?
    var confirmation: (String, CheckedContinuation<Void, Error>)?
    var last = ""
    var lastDeadline = ""
    var states = [String: String]()
    var bodies = [String: String]()
    var flags = [String: String]()
    var questions = [String: ThreadEntry]()
    var cancelling = Set<String>()
    var replies = [String: String]()
    var entries = Set<String>()
    var panel = [String: String]()
    var lastAliases: DeviceAliases?
    var updating = false
    var pairing = false
    private var certificate: AsyncStream<Void>.Continuation?
    #if DEBUG && WINK_ENGINE_LAB
    nonisolated static let memory = Mutex([String: Data]())
    #endif

    init(_ id: UUID, _ root: URL, _ origin: String) throws {
        self.id = id
        self.origin = origin
        let home = root.resolvingSymlinksInPath().appendingPathComponent("WinkEngine", isDirectory: true)
        link = home.appendingPathComponent("link")
        let queue = home.appendingPathComponent("queue")
        let voice = home.appendingPathComponent("voice")
        for dir in [home, link, queue, voice] {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            guard try dir.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true else {
                throw CocoaError(.fileReadNoPermission)
            }
        }
        #if DEBUG && WINK_ENGINE_LAB
        if origin.hasPrefix("http://127.0.0.1:") {
            keys = RelayKeys(
                save: { kid, data in
                    try Self.memory.withLock { dict in
                        guard dict[kid] == nil else { throw CocoaError(.fileWriteFileExists) }
                        dict[kid] = data
                    }
                },
                read: { kid in
                    guard let data = Self.memory.withLock({ $0[kid] }) else { throw CocoaError(.fileReadNoSuchFile) }
                    return data
                },
                remove: { kid in Self.memory.withLock { $0.removeValue(forKey: kid) != nil } }
            )
        }
        #endif
        #if DEBUG && WINK_ENGINE_LAB
        // A test supervisor may hand a disposable wrapping key to two independent
        // processes. Never touch the user's keychain during a loopback test.
        if let lab = ProcessInfo.processInfo.environment["WINK_LAB_EPHEMERAL"] {
            guard let data = Data(base64Encoded: lab), data.count == 32 else { throw CocoaError(.fileReadNoPermission) }
            let wrapper = SymmetricKey(data: data)
            @Sendable func vault(_ kid: String) -> URL {
                let name = SHA256.hash(data: Data(kid.utf8)).map { String(format: "%02x", $0) }.joined()
                return home.appendingPathComponent(name + ".fixture.sealed")
            }
            keys = RelayKeys(
                save: { kid, seeds in
                    let box = try AES.GCM.seal(seeds, using: wrapper, authenticating: Data(kid.utf8))
                    guard let sealed = box.combined else { throw CocoaError(.fileWriteUnknown) }
                    try sealed.write(to: vault(kid), options: .withoutOverwriting)
                },
                read: { kid in
                    let box = try AES.GCM.SealedBox(combined: Data(contentsOf: vault(kid)))
                    return try AES.GCM.open(box, using: wrapper, authenticating: Data(kid.utf8))
                },
                remove: { kid in
                    do {
                        try FileManager.default.removeItem(at: vault(kid))
                        return true
                    } catch { return (error as? CocoaError)?.code == .fileNoSuchFile }
                }
            )
        }
        #endif
        let file = link.appendingPathComponent(RelayState.file)
        let saved = FileManager.default.fileExists(atPath: file.path)
        let restored = saved ? try JSONDecoder().decode(RelayState.self, from: Data(contentsOf: file)) : nil
        let marker = link.appendingPathComponent("transition.json")
        let current = ChannelRecord.owner(of: queue)
        if let restored {
            guard restored.origin == origin else { throw CocoaError(.fileReadNoPermission) }
            if current != ChannelRecord.Owner(restored) {
                // A crash between installing the new keys and settling the old queue.
                // Never adopt an unknown queue on the strength of the new keys alone.
                let pending = try JSONDecoder().decode(Transition.self, from: Data(contentsOf: marker))
                guard pending.origin == origin, pending.previous == current else { throw CocoaError(.fileReadNoPermission) }
            }
        }
        if restored == nil || current == nil { try Self.requireEmpty(queue) }
        courier = Courier(folder: queue)
        // The engines present their own native overlay. Select the same policy
        // source as the iOS overlay before restoring or replacing the transport.
        courier.presentsOverlay = true
        courier.voiceNotes = voice
        if saved {
            courier.restore(from: link, keys: keys)
            guard courier.relay != nil, let restored, ChannelRecord.owner(of: queue) == ChannelRecord.Owner(restored) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            courier.blockedUntil = restored.blockedUntil
        }
        if FileManager.default.fileExists(atPath: marker.path) {
            if let restored, !restored.revoked, !restored.canRestoreTools {
                pairing = (restored.blockedUntil ?? .distantPast) <= Date()
            } else {
                try FileManager.default.removeItem(at: marker)
            }
        }
        courier.stamp = { [weak self] instruction in
            instruction.metadata = self?.context
        }
        courier.recordReplaced = { [weak self] in self?.resetHistory() }
        courier.changed = { [weak self] in self?.update() }
        courier.activityChanged = courier.changed
        SessionPolicy.select(courier.relay?.limits)
        courier.automaticDelivery = true
    }

    private func completeTransition() {
        // Keep the journal through a second interruption, including a failed network round.
        let file = link.appendingPathComponent(RelayState.file)
        guard let data = try? Data(contentsOf: file),
            let state = try? JSONDecoder().decode(RelayState.self, from: data),
            state.canRestoreTools, state.origin == origin, ChannelRecord.owner(of: courier.record.root) == ChannelRecord.Owner(state)
        else { return }
        try? FileManager.default.removeItem(at: link.appendingPathComponent("transition.json"))
    }

    private struct Transition: Codable {
        let origin: String
        let previous: ChannelRecord.Owner?
    }

    private static func requireEmpty(_ queue: URL) throws {
        var failed = false
        let keys: Set<URLResourceKey> = [.isDirectoryKey, .isSymbolicLinkKey]
        guard
            let files = FileManager.default.enumerator(
                at: queue,
                includingPropertiesForKeys: Array(keys),
                errorHandler: { _, _ in
                    failed = true
                    return false
                }
            )
        else { throw CocoaError(.fileReadCorruptFile) }
        for case let file as URL in files {
            let info = try file.resourceValues(forKeys: keys)
            guard info.isDirectory == true, info.isSymbolicLink == false else { throw CocoaError(.fileReadCorruptFile) }
        }
        guard !failed else { throw CocoaError(.fileReadCorruptFile) }
    }

    func resetHistory() {
        endPreview()
        states.removeAll()
        bodies.removeAll()
        flags.removeAll()
        questions.removeAll()
        cancelling.removeAll()
        replies.removeAll()
        entries.removeAll()
        panel.removeAll()
        lastAliases = nil
        mail.withLock { box in
            if box.generation == id {
                box.drafts = EngineDraftArchive()
                box.clearImage()
                box.clearThumbnail()
                box.events.removeAll()
                box.refill = false
            }
        }
        Self.emit(id, "reset", "channel")
        last = ""
    }

    private var active = true
    private var visibility: Task<Void, Never>?

    func setActive(_ value: Bool) {
        guard active != value else { return }
        active = value
        let previous = visibility
        if !value {
            courier.automaticDelivery = false
            courier.cancelWake()
            endPreview()
            mail.withLock { if $0.generation == id { $0.clearThumbnail() } }
        }
        visibility = Task {
            await previous?.value
            guard Self.current === self else { return }
            if !value { await courier.setDeliveryActive(false) }
            await courier.relay?.foreground(value, resume: false)
            guard value, active, Self.current === self else { return }
            courier.automaticDelivery = true
            // Serialize lifecycle changes, never the network work they trigger.
            // A second background event must close the socket even during a slow refresh.
            if courier.hasDeliveryWork || courier.testingConnection {
                Task {
                    guard Self.current === self, active else { return }
                    await courier.resumeDelivery()
                }
            }
        }
    }

    func close() {
        viewer.stopObserving()
        endPreview()
        Self.current = nil
        operation?.cancel()
        if let confirmation { confirm(confirmation.0, false) }
        courier.recordReplaced = { [weak self] in self?.resetHistory() }
        courier.changed = {}
        courier.activityChanged = {}
        courier.automaticDelivery = false
        courier.cancelWake()
        Self.closing = Task {
            await visibility?.value
            await operation?.value
            await courier.relay?.foreground(false)
            courier.transport = nil
            SessionPolicy.select(nil)
            await courier.finishRound()
            Self.closing = nil
        }
    }

    // A session can exist before the host signs the device. Wait for Courier's
    // notification instead of flashing the code entry screen or polling the relay.
    private func awaitCertificate() async {
        guard courier.pairing == .unpaired, courier.relay != nil else { return }
        let (events, signal) = AsyncStream<Void>.makeStream()
        certificate = signal
        let timeout = Task {
            try? await Task.sleep(for: .seconds(5))
            signal.finish()
        }
        defer {
            timeout.cancel()
            signal.finish()
            certificate = nil
        }
        for await _ in events { break }
    }

    func update() {
        if courier.pairing != .unpaired { certificate?.finish() }
        guard !updating else { return }
        updating = true
        DispatchQueue.main.async { [weak self] in
            self?.updating = false
            self?.snapshot()
        }
    }

    var status: String {
        if pairing { return "pairing" }
        if courier.pairing == .revoked { return "revoked" }
        if let until = courier.blockedUntil, until > Date() { return "blocked" }
        return courier.pairing?.rawValue ?? (courier.wasLinked ? "paired" : "unpaired")
    }

    private var canReplay: Bool {
        mail.withLock { box in
            guard box.generation == id else { return false }
            if box.events.count >= 480 {
                box.refill = true
                return false
            }
            return true
        }
    }

    func panelEvent(_ type: String, _ state: String, _ date: Date? = nil, _ text: String = "") {
        let stamp = date?.ISO8601Format() ?? ""
        let category = type == "usage" || type == "identifier" ? type + state : type
        let value = state + "|" + stamp + "|" + text
        guard panel[category] != value else { return }
        panel[category] = value
        Self.emit(id, type, state, stamp, text)
    }

    private var readyForEcho: Bool {
        guard status == "paired", let relay = courier.relay else { return false }
        let snapshot = WinkConnectionStatus(
            channel: relay.diagnosticChannel,
            matches: true,
            pairing: courier.pairing,
            reached: courier.link?.reached == true,
            host: courier.host,
            now: Date(),
            deviceID: relay.diagnosticID,
            outdated: courier.link?.outdated == true
        )
        return snapshot.canTestEcho
    }

    private var offersEcho: Bool {
        status == "paired" && (readyForEcho || courier.heldLight()?.light == .echo)
    }

    private func sendProbe(_ mark: UUID) -> String? {
        // Diagnostic traffic must not carry the host scene.
        let fields = context
        context = nil
        defer { context = fields }
        return courier.sendRoundTrip(mark)
    }

    func testEcho() {
        guard operation == nil, offersEcho, let relay = courier.relay else {
            if !courier.testingConnection { panelEvent("echo", "unavailable") }
            return
        }
        let mark = UUID()
        courier.testingConnection = true
        panelEvent("echo", "checking")
        operation = Task {
            defer {
                operation = nil
                courier.testingConnection = false
                if Self.current === self, courier.relay === relay, status == "paired" {
                    if !courier.hasDeliveryWork { Task { await courier.resumeDelivery() } }
                    snapshot()
                }
            }
            @MainActor func active() -> Bool {
                !Task.isCancelled && Self.current === self && courier.relay === relay && status == "paired"
            }
            if courier.resting { await courier.refresh() }
            for _ in 0..<15 where !readyForEcho {
                guard active() else { return }
                try? await Task.sleep(for: .seconds(1))
            }
            guard active() else { return }
            guard readyForEcho, let original = sendProbe(mark) else { return panelEvent("echo", "failed") }
            panelEvent("echo", "queued")
            for _ in 0..<45 {
                guard active() else { return }
                guard let key = courier.roundTripID(for: mark, original: original) else { return panelEvent("echo", "failed") }
                if courier.record.note(of: key, in: .done) == "Echo Wink test " + mark.uuidString {
                    return panelEvent("echo", "confirmed", Date())
                }
                if courier.record.contains(key, in: .failed) { return panelEvent("echo", "failed") }
                if courier.record.wasReceived(key) { panelEvent("echo", "received") }
                try? await Task.sleep(for: .seconds(1))
            }
            if active() { panelEvent("echo", "timeout") }
        }
    }

    private func showInboxNotice(resting: Bool) {
        let pair: WinkConnectionStatus.Pair
        if courier.pairing == .revoked {
            pair = .revoked
        } else if courier.relay == nil {
            pair = .missing
        } else if courier.pairing == .paired || courier.isRestoring {
            pair = .enrolled
        } else {
            pair = .pending
        }
        let notice = InboxNotice.current(
            pair: pair,
            light: courier.shownLight(),
            outdated: courier.link?.outdated == true,
            resting: resting,
            checked: courier.knownPanel?.checked
        )
        switch notice {
        case nil: panelEvent("inboxNotice", "clear")
        case .notPaired: panelEvent("inboxNotice", "notPaired")
        case .pending: panelEvent("inboxNotice", "pending")
        case .revoked: panelEvent("inboxNotice", "revoked")
        case .differentRelay: panelEvent("inboxNotice", "differentRelay")
        case .unreachable: panelEvent("inboxNotice", "unreachable")
        case .outdated: panelEvent("inboxNotice", "outdated")
        case .neverConnected: panelEvent("inboxNotice", "neverConnected")
        case .checking: panelEvent("inboxNotice", "checking")
        case .waiting: panelEvent("inboxNotice", "waiting")
        case .echo: panelEvent("inboxNotice", "echo")
        case .computerOffline(let date): panelEvent("inboxNotice", "computerOffline", date)
        case .lastConnection(let date): panelEvent("inboxNotice", "lastConnection", date)
        case .lastContact(let minutes): panelEvent("inboxNotice", "lastContact", nil, String(minutes))
        case .unattended(let reason): panelEvent("inboxNotice", "unattended", nil, reason ?? "")
        }
    }

    func showPanel() {
        let resting = courier.resting || courier.link == nil
        showInboxNotice(resting: resting)
        if !courier.testingConnection { panelEvent("echo", operation == nil && offersEcho ? "available" : "unavailable") }
        let limits = RelayPolicy.$current.withValue(nil) { SessionPolicy.display }
        panelEvent("policy", "text", nil, String(limits.textCharacters) + "/" + String(limits.textBytes))
        let activity = resting ? "resting" : courier.link?.reached == true ? "live" : "checking"
        panelEvent("activity", activity)
        let light: String
        // Only a light confirmed for this device can survive an idle period.
        switch resting ? (courier.knownLight ?? .checking) : courier.shownLight() {
        case .checking: light = "checking"
        case .red: light = "red"
        case .orange: light = "orange"
        case .yellow: light = "yellow"
        case .waitingForStatus: light = "waitingForStatus"
        case .green: light = "green"
        case .echo: light = "echo"
        }
        let held = courier.heldLight()
        let agent = held?.agent ?? (resting ? nil : courier.host.attendance?.agent) ?? ""
        panelEvent("light", light, courier.knownPanel?.checked, agent)
        let signed = (resting ? nil : courier.host.attendance?.heard) ?? (held == nil ? nil : courier.knownPanel?.signed)
        panelEvent("signal", "signed", signed)
        if let link = courier.link {
            if link.reached { panelEvent("compatibility", "supported") } else if link.outdated { panelEvent("compatibility", "outdated") }
        }
        // Match the diagnostic identifiers displayed by the iOS account section.
        if let relay = courier.relay {
            panelEvent("identifier", "channel", nil, relay.diagnosticChannel)
            panelEvent("identifier", "device", nil, relay.diagnosticID)
        }
        if let names = courier.knownPanel?.aliases, names != lastAliases {
            lastAliases = names
            Self.emit(id, "alias", "account", String(names.account.revision), names.account.alias)
            Self.emit(id, "alias", "device", String(names.device.revision), names.device.alias)
        }
        if let usage = courier.weekLeft(heard: nil) {
            panelEvent("usage", "messages", usage.resetAt, String(usage.messages) + "/" + String(usage.limit))
            panelEvent("usage", "media", usage.resetAt, String(usage.media) + "/" + String(usage.mediaLimit))
        } else if panel.removeValue(forKey: "usagemessages") != nil {
            panel.removeValue(forKey: "usagemedia")
            Self.emit(id, "usage", "unknown")
        }
    }

    // A cancellation can still be in the outbox when a new client opens the same profile.
    private func cancellationTargets(in ids: [String]) -> Set<String> {
        let record = courier.record
        return Set(
            ids.compactMap { key in
                guard let item = record.instruction(key), item.kind == .cancellation else { return nil }
                return item.refersTo
            }
        )
    }

    func snapshot() {
        guard Self.current === self else { return }
        let currentStatus = status
        let deadline =
            currentStatus == "blocked"
            ? courier.blockedUntil.flatMap { end in
                end == .distantFuture ? nil : end.ISO8601Format()
            } ?? "" : ""
        if last != currentStatus || lastDeadline != deadline {
            if mail.withLock({ $0.events.count >= 500 }) {
                mail.withLock { $0.refill = true }
                return
            }
            if currentStatus == "blocked" {
                // A temporary suspension hides the panel without replacing the channel.
                // Keep the journal and pending operations. Invalidate only the delivery
                // caches so a successful recheck repopulates even an unchanged panel.
                endPreview()
                flags.removeAll()
                replies.removeAll()
                entries.removeAll()
                panel.removeAll()
                lastAliases = nil
            }
            let root = courier.record.root
            let owner = ChannelRecord.owner(of: root)
            mail.withLock { box in
                guard box.generation == id else { return }
                if let owner {
                    let file = root.appendingPathComponent(".engine-drafts-" + owner.scope)
                    if currentStatus == "revoked" { try? FileManager.default.removeItem(at: file) }
                    if currentStatus == "paired" {
                        if box.drafts.file != file { box.drafts = EngineDraftArchive(file: file) }
                        return
                    }
                }
                box.drafts = EngineDraftArchive()
            }
            last = currentStatus
            lastDeadline = deadline
            Self.emit(id, "status", last, "", deadline)
        }
        guard !pairing, status != "blocked", courier.relay != nil else { return }
        guard canReplay else { return }
        if status == "paired" { showPanel() }
        let record = courier.record
        let folder = record.folder(of: .thread)
        let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        let ids = record.ids(in: .outbox).sorted()
        let visible = Set(ids.filter { !record.isWithdrawn($0) })
        let cancelled = cancelling.union(cancellationTargets(in: ids))
        for key in Set(states.keys).subtracting(visible) {
            guard canReplay else { return }
            states[key] = nil
            bodies[key] = nil
            Self.emit(id, "task", "removed", key)
        }
        // The game can keep a small window of rows. The folded mark must still
        // cover all waiting threads, including a follow-up to a completed task.
        let now = Date()
        let probes = courier.roundTripIDs
        var waiting = Set<String>()
        var answered = Set<String>()
        var latestMessage = [String: String]()
        for key in ids where visible.contains(key) && !probes.contains(key) {
            guard canReplay else { return }
            guard let item = record.instruction(key) else { continue }
            let hasDone = record.contains(key, in: .done)
            let hasFailure = record.contains(key, in: .failed)
            let doneAt = hasDone ? record.modificationDate(of: key, in: .done) : nil
            let failedAt = hasFailure ? record.modificationDate(of: key, in: .failed) : nil
            let done = hasDone && (!hasFailure || (doneAt ?? .distantPast) >= (failedAt ?? .distantPast))
            let finishedAt = (done ? doneAt : failedAt)?.ISO8601Format() ?? ""
            let received = record.contains(key, inAnyOf: .received, .working)
            let failure = hasFailure && !done && record.wasCancelled(key) ? "cancelled" : "failed"
            let state = done ? "done" : hasFailure ? failure : received ? "received" : "pending"
            if courier.history[key] == nil, item.kind != .cancellation {
                let thread = item.thread == nil || courier.awaitsResend(key) ? key : item.thread ?? key
                if thread != key {
                    latestMessage[thread] = key
                    if let answer = item.answers { answered.insert(answer) }
                }
                if state == "pending" || state == "received" {
                    let news =
                        state == "received"
                        ? [record.modificationDate(of: key, in: .working), record.modificationDate(of: key, in: .received)].compactMap {
                            $0
                        }.max()
                        : nil
                    if !record.contains(key, in: .ended), now.timeIntervalSince(news ?? now) < Courier.maximumSilence {
                        waiting.insert(thread)
                    }
                }
            }
            let attempted = record.contains(key, inAnyOf: .handed, .sent, .received)
            let cancelable =
                !record.contains(key, inAnyOf: .done, .failed, .ended) && item.kind != .cancellation && !cancelled.contains(key)
            let editable = cancelable && item.answers == nil && (!received || item.thread == nil)
            let ext = item.attachments?.first.map { ($0.name as NSString).pathExtension.lowercased() } ?? ""
            let media = ["png": "image", "m4a": "audio", "mp4": "video"][ext] ?? ""
            var notice = ""
            var cap = ""
            var retryAt = ""
            var upgrade = false
            switch courier.notice(key, now: now) {
            case .waiting: notice = "waiting"
            case .expired: notice = "expired"
            case .retrying: notice = "retrying"
            case .limit(let reason, let date):
                notice = "limit"
                cap = reason.rawValue
                retryAt = date.ISO8601Format()
                upgrade = [.month, .recordings, .weeklyMedia, .weeklyText].contains(reason)
            case nil: break
            }
            let deliveryActivity: String
            switch state == "pending" ? courier.activity(key) : nil {
            case .sending: deliveryActivity = "sending"
            case .awaitingHost: deliveryActivity = "awaitingHost"
            case nil: deliveryActivity = ""
            }
            let permissions = [
                media, finishedAt, String(attempted), String(editable), String(cancelable), notice, cap, retryAt, deliveryActivity,
            ].joined(separator: "|")
            if states[key] != state || bodies[key] != item.text || flags[key] != permissions {
                flags[key] = permissions
                states[key] = state
                bodies[key] = item.text
                // Match ConversationCard's visual hints without presenting free text
                // as an explicit choice. During replay the question may arrive later.
                var matched = ""
                if item.option == nil, let answer = item.answers, WinkProtocol.isValidID(answer) {
                    var question = questions[answer]
                    if question == nil, names.contains(answer + ".json"),
                        let data = Self.retained(folder.appendingPathComponent(answer + ".json"), limit: 1_048_576),
                        let saved = try? WinkProtocol.decoder().decode(ThreadEntry.self, from: data),
                        saved.id == answer, saved.kind == .question
                    {
                        question = saved
                    }
                    if let question, question.thread == item.thread {
                        let words = Set(item.text.components(separatedBy: ", "))
                        matched = (question.options ?? []).prefix(ThreadEntry.maxOptions).enumerated()
                            .filter { words.contains($0.element) }.map { String($0.offset) }.joined(separator: ",")
                    }
                }
                Self.emit(
                    id,
                    "task",
                    state,
                    key,
                    item.text,
                    extra: [
                        "selected": item.option.map(String.init) ?? "", "matched": matched,
                        "thread": item.thread ?? key, "answers": item.answers ?? "", "refersTo": item.refersTo ?? "",
                        "kind": item.kind?.rawValue ?? "instruction", "media": media,
                        "voice": String(item.attachments?.contains { $0.name.lowercased().hasSuffix(".m4a") } == true),
                        "attempted": String(attempted), "finishedAt": finishedAt,
                        "editable": String(editable), "cancelable": String(cancelable), "deliveryActivity": deliveryActivity,
                        "notice": notice, "cap": cap, "retryAt": retryAt, "offersUpgrade": String(upgrade),
                    ]
                )
            }
            let note = record.note(of: key, in: done ? .done : .working)
            let token = (done ? "done" : "progress") + note
            if !note.isEmpty && replies[key] != token && (done || replies[key]?.hasPrefix("done") != true) {
                replies[key] = token
                Self.emit(id, "reply", done ? "done" : "progress", key, note)
            }
        }
        for name in names.sorted() where name.hasSuffix(".json") && !entries.contains(name) {
            guard canReplay else { return }
            guard WinkProtocol.isValidID(String(name.dropLast(5))),
                let data = try? Data(contentsOf: folder.appendingPathComponent(name)),
                let entry = try? WinkProtocol.decoder().decode(ThreadEntry.self, from: data),
                entry.id + ".json" == name
            else { continue }
            entries.insert(name)
            if probes.contains(entry.thread) { continue }
            var fields = [
                "thread": entry.thread, "about": entry.about ?? "", "header": entry.header ?? "",
                "at": entry.at.ISO8601Format(), "multiple": entry.multiple == true ? "true" : "false",
            ]
            let choices = (entry.options ?? []).prefix(ThreadEntry.maxOptions)
            fields["optionCount"] = String(choices.count)
            for (index, choice) in choices.enumerated() { fields["option" + String(index)] = choice }
            if entry.kind == .question { questions[entry.id] = entry }
            Self.emit(id, "entry", entry.kind.rawValue, entry.id, entry.text, extra: fields)
            guard entry.kind == .reply || entry.kind == .step || entry.kind == .note else { continue }
            let key = entry.about ?? entry.thread
            let state = entry.kind == .reply ? "done" : "progress"
            if state == "progress"
                && (states[key] == "done" || states[key] == "failed" || states[key] == "cancelled"
                    || replies[key]?.hasPrefix("done") == true)
            {
                continue
            }
            if replies[key] != state + entry.text {
                replies[key] = state + entry.text
                Self.emit(id, "reply", state, key, entry.text)
            }
        }
        let asking = questions.values.contains { question in
            waiting.contains(question.thread) && !answered.contains(question.id)
                && ((latestMessage[question.thread] ?? "") <= question.id || question.about == latestMessage[question.thread])
                && names.contains(question.id + ".json")
        }
        panelEvent("badge", asking ? "asking" : "count", nil, String(waiting.count))
    }

    func error(_ code: String) { Self.emit(id, "error", code) }

    func endPreview() {
        viewer.close()
        mail.withLock { box in if box.generation == id { box.clearImage() } }
    }

    nonisolated private static func retained(_ url: URL, limit: Int) -> Data? {
        let fd = open(url.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW_ANY | O_NONBLOCK)
        guard fd >= 0 else { return nil }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? handle.close() }
        var meta = stat()
        guard fstat(fd, &meta) == 0, meta.st_mode & S_IFMT == S_IFREG, meta.st_nlink == 1,
            meta.st_size > 0, meta.st_size <= limit,
            let data = try? handle.read(upToCount: Int(meta.st_size) + 1), data.count == meta.st_size
        else { return nil }
        return data
    }

    func thumbnail(_ target: String, _ size: Int, _ serial: UInt64, _ focus: UUID) {
        let record = courier.record
        let file: URL? = {
            guard active, !pairing, let item = record.instruction(target), item.id == target,
                !record.isWithdrawn(target), let name = item.attachments?.first?.name,
                name.lowercased().hasSuffix(".png"), !name.contains("/"), !name.contains("\\")
            else { return nil }
            return record.files(of: item).first { $0.lastPathComponent == name }
        }()
        let generation = id
        Task.detached(priority: .utility) {
            let rgba = file.flatMap { Self.thumbnailPixels($0, size) }
            await MainActor.run {
                mail.withLock { box in
                    guard box.generation == generation, box.focus == focus, box.thumbPending, box.thumbSerial == serial else { return }
                    box.thumbPending = false
                    let valid = rgba != nil && file != nil && !record.isWithdrawn(target) && record.instruction(target)?.id == target
                    let fields = [
                        "type": valid ? "thumbnail" : "error", "state": valid ? "image" : "thumbnail",
                        "id": target, "text": String(serial), "size": String(size),
                    ]
                    guard let notice = try? JSONEncoder().encode(fields) else { return }
                    box.thumb = valid ? rgba : nil
                    box.thumbNotice = notice
                    box.events.append(notice)
                }
            }
        }
    }

    nonisolated private static func thumbnailPixels(_ file: URL, _ side: Int) -> Data? {
        guard let bytes = retained(file, limit: 5_000_000), let image = decodedImage(bytes),
            let space = CGColorSpace(name: CGColorSpace.sRGB),
            let bitmap = CGContext(
                data: nil,
                width: side,
                height: side,
                bitsPerComponent: 8,
                bytesPerRow: side * 4,
                space: space,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
            ),
            let pixels = bitmap.data?.assumingMemoryBound(to: UInt8.self)
        else { return nil }
        let length = CGFloat(side)
        let scale = length / CGFloat(min(image.width, image.height))
        let w = CGFloat(image.width) * scale
        let h = CGFloat(image.height) * scale
        bitmap.interpolationQuality = .high
        bitmap.draw(image, in: CGRect(x: (length - w) / 2, y: (length - h) / 2, width: w, height: h))
        var out = Data(count: side * side * 4)
        out.withUnsafeMutableBytes { raw in
            let dst = raw.bindMemory(to: UInt8.self)
            for y in 0..<side {
                for x in 0..<side {
                    let i = (y * side + x) * 4
                    let j = ((side - 1 - y) * side + x) * 4
                    let alpha = Int(pixels[i + 3])
                    dst[j + 3] = UInt8(alpha)
                    if alpha > 0 {
                        for k in 0..<3 { dst[j + k] = UInt8(clamping: (Int(pixels[i + k]) * 255 + alpha / 2) / alpha) }
                    }
                }
            }
        }
        withExtendedLifetime(bitmap) {}
        return out
    }

    private static func validImage(_ data: Data) -> Bool { decodedImage(data) != nil }

    nonisolated private static func decodedImage(_ data: Data) -> CGImage? {
        guard data.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]),
            let source = CGImageSourceCreateWithData(data as CFData, nil),
            CGImageSourceGetType(source) == UTType.png.identifier as CFString,
            CGImageSourceGetCount(source) == 1,
            let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
            let w = properties[kCGImagePropertyPixelWidth] as? Int, let h = properties[kCGImagePropertyPixelHeight] as? Int,
            (1...8192).contains(w), (1...8192).contains(h), w * h <= 16_777_216,
            let decoded = CGImageSourceCreateImageAtIndex(source, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary),
            decoded.width == w, decoded.height == h, CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete
        else { return nil }
        return decoded
    }

    func preview(_ target: String, _ input: Data?, _ kind: Int32, _ number: String) {
        #if !WINK_ENGINE_LAB
        guard NSApp?.isActive == true else { return Self.emit(id, "error", "preview", target, number) }
        #endif
        let video = kind == 2
        let suffix = [".png", ".m4a", ".mp4"][Int(kind)]
        guard !pairing else { return Self.emit(id, "error", "preview", target, number) }
        var media = input
        if !target.isEmpty {
            let record = courier.record
            guard let item = record.instruction(target), item.id == target, !record.isWithdrawn(target),
                let name = item.attachments?.first(where: { $0.name.lowercased().hasSuffix(suffix) })?.name,
                !name.contains("/"), !name.contains("\\"),
                let file = record.files(of: item).first(where: { $0.lastPathComponent == name }),
                let bytes = Self.retained(
                    file,
                    limit: kind == 0 ? 5_000_000 : video ? RelayPolicy.bootstrap.video : RelayPolicy.bootstrap.audio
                )
            else { return Self.emit(id, "error", "preview", target, number) }
            if kind == 0 {
                guard Self.validImage(bytes),
                    let notice = try? JSONEncoder().encode(["type": "preview", "state": "image", "id": target, "text": number]),
                    mail.withLock({ box in
                        guard box.generation == id, box.image == nil, box.events.count < 488 else { return false }
                        box.image = bytes
                        box.notice = notice
                        box.events.append(notice)
                        return true
                    })
                else { return Self.emit(id, "error", "preview", target, number) }
                return
            }
            media = bytes
        }
        guard let media else { return Self.emit(id, "error", "preview", target, number) }
        viewer.open(media, video: video) { [weak self] state in
            guard let self else { return }
            if state.hasPrefix("failed") {
                #if DEBUG && WINK_ENGINE_LAB
                Self.emit(self.id, "diagnostic", state)
                #endif
                Self.emit(self.id, "error", "preview", target, number)
            } else {
                Self.emit(self.id, "preview", state, target, number)
            }
        }
    }

    func submitMedia(_ target: String?, _ text: String, _ question: String, _ data: Data, _ kind: Int32, _ voice: Data?) {
        let failure = target == nil ? "send" : "reply"
        guard operation == nil, status == "paired", let relay = courier.relay else { return error(failure) }
        let fields = context
        operation = Task {
            var files = [URL]()
            defer {
                operation = nil
                for file in files { try? FileManager.default.removeItem(at: file) }
                snapshot()
            }
            do {
                var parts = [(data, kind)]
                if let voice { parts.append((voice, 1)) }
                for (bytes, type) in parts {
                    try Task.checkCancellation()
                    let ext = ["png", "m4a", "mp4"][Int(type)]
                    let file = courier.voiceNotes.appendingPathComponent(UUID().uuidString + "." + ext)
                    try bytes.write(to: file, options: .withoutOverwriting)
                    files.append(file)
                    if type == 0 {
                        _ = try RelayDevice.Declaration.sealedSize(ofPlain: bytes.count, for: .screenshot)
                        guard Self.validImage(bytes) else { return error(failure) }
                    } else {
                        let media: WinkMedia.Kind = type == 1 ? .audio : .video
                        _ = try RelayDevice.Declaration.sealedSize(ofPlain: bytes.count, for: media)
                        _ = try await WinkMedia.durationMs(of: file, kind: media)
                    }
                }
                try Task.checkCancellation()
                guard Self.current === self, courier.relay === relay, status == "paired" else { return error(failure) }
                // A scene may have changed during asynchronous validation.
                let currentFields = context
                context = fields
                defer { context = currentFields }
                if let target {
                    action("reply", target, text, question, -1, attachments: files)
                } else {
                    guard let key = courier.send(text: text, attachments: files) else { return error(failure) }
                    Self.emit(id, "queued", "", key)
                    update()
                }
            } catch { self.error(failure) }
        }
    }

    func action(_ action: String, _ target: String, _ text: String, _ question: String, _ option: Int, attachments: [URL] = []) {
        let record = courier.record
        guard status == "paired", courier.relay != nil, let item = record.instruction(target),
            item.id == target, !record.isWithdrawn(target), !record.contains(target, in: .ended)
        else { return error(action) }
        switch action {
        case "reply":
            guard item.thread == nil, item.kind != .cancellation,
                !record.contains(target, in: .failed) || record.wasCancelled(target)
            else { return error(action) }
            if !question.isEmpty {
                guard let prompt = questions[question], prompt.thread == target,
                    !record.ids(in: .outbox).contains(where: { key in
                        guard !record.isWithdrawn(key), let message = record.instruction(key),
                            message.thread == target, !courier.awaitsResend(key)
                        else { return false }
                        return message.answers == question || (key > question && prompt.about != key)
                    })
                else { return error(action) }
                if record.wasCancelled(target) {
                    let latest = record.ids(in: .outbox).filter { key in
                        guard !record.isWithdrawn(key), !courier.awaitsResend(key),
                            let message = record.instruction(key)
                        else { return false }
                        return message.thread == target && message.effectiveKind == .message
                    }.max()
                    guard let latest, prompt.about.map({ $0 == latest }) ?? (latest < question),
                        !record.contains(latest, inAnyOf: .failed, .done, .ended)
                    else { return error(action) }
                }
                if option >= 0 {
                    guard prompt.multiple != true, let choices = prompt.options, choices.indices.contains(option),
                        choices[option] == text
                    else { return error(action) }
                }
            }
            guard
                let key = courier.send(
                    text: text,
                    attachments: attachments,
                    thread: target,
                    answers: question.isEmpty ? nil : question,
                    option: option < 0 ? nil : option
                )
            else { return error(action) }
            Self.emit(id, "queued", action, key)
        case "rewrite":
            guard item.answers == nil, item.kind != .cancellation, !cancelling.contains(target),
                !record.contains(target, inAnyOf: .done, .failed),
                !cancellationTargets(in: record.ids(in: .outbox)).contains(target)
            else { return error(action) }
            if record.contains(target, inAnyOf: .received, .working) {
                // A received task stays intact. The correction carries only the new text.
                guard item.thread == nil,
                    courier.send(text: text, attachments: [], kind: .correction, refersTo: target) != nil
                else { return error(action) }
            } else {
                guard courier.rewrite(target, text: text, replacing: nil) else { return error(action) }
                courier.requestDelivery(target)
            }
            Self.emit(id, "action", action, target)
        case "cancel":
            guard !record.contains(target, inAnyOf: .done, .failed), item.kind != .cancellation,
                !cancellationTargets(in: record.ids(in: .outbox)).contains(target), cancelling.insert(target).inserted
            else { return error(action) }
            courier.cancel(item)
            let recorded =
                !record.hasManifest(target) || record.isWithdrawn(target)
                || cancellationTargets(in: record.ids(in: .outbox)).contains(target)
            guard recorded else {
                cancelling.remove(target)
                return error(action)
            }
            Self.emit(id, "action", action, target)
        case "retry":
            guard !record.wasCancelled(target), let key = courier.retry(target) else { return error(action) }
            Self.emit(id, "queued", action, key)
        default: return error("invalid")
        }
        update()
    }

    func send(_ text: String, _ image: Data?) {
        guard status == "paired", courier.relay != nil, image != nil || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else { return error("send") }
        let file = courier.voiceNotes.appendingPathComponent(UUID().uuidString + ".png")
        defer { if image != nil { try? FileManager.default.removeItem(at: file) } }
        do {
            if let image {
                _ = try RelayDevice.Declaration.sealedSize(ofPlain: image.count, for: .screenshot)
                try image.write(to: file, options: .withoutOverwriting)
                guard Self.validImage(image) else { return error("send") }
            }
            guard let key = courier.send(text: text, attachments: image == nil ? [] : [file]) else { return error("send") }
            Self.emit(id, "queued", "", key)
            update()
        } catch { self.error("send") }
    }

    func rename(_ name: String, _ revision: Int) {
        guard operation == nil else { return error("busy") }
        guard status == "paired", let relay = courier.relay, let device = courier.device else { return error("alias") }
        guard let saved = courier.knownPanel?.aliases?.device, saved.id == device, saved.revision == revision else {
            return error("aliasConflict")
        }
        operation = Task {
            defer {
                operation = nil
                snapshot()
            }
            do {
                _ = await courier.connectedTransport()
                try Task.checkCancellation()
                let edit = DeviceAliases.Edit(device: device, revision: revision, alias: name)
                _ = try await courier.names(of: relay, saving: edit)
                Self.emit(id, "action", "alias")
            } catch let failure as RelayFailure where failure.status == 409 {
                if !Task.isCancelled { _ = try? await courier.names(of: relay) }
                self.error("aliasConflict")
            } catch { self.error("alias") }
        }
    }

    var context: [String: String]?

    func refresh() {
        guard operation == nil else { return error("busy") }
        guard let device = courier.relay else { return error("refresh") }
        operation = Task {
            defer {
                operation = nil
                snapshot()
            }
            _ = await courier.connectedTransport()
            do {
                try Task.checkCancellation()
                try await device.snapshot()
                courier.remember { $0.checked = .now }
                if courier.hasDeliveryWork { await courier.resumeDelivery() }
                Self.emit(id, "refreshed", status)
            } catch { self.error("refresh") }
        }
    }

    func pair(_ code: String, _ name: String) {
        let replacesPending = courier.hasUnsent || courier.hasDeliveryWork
        guard operation == nil, !replacesPending || status == "revoked", status != "paired", status != "blocked" else {
            return error("busy")
        }
        endPreview()
        pairing = true
        snapshot()
        operation = Task {
            defer {
                operation = nil
                pairing = false
                snapshot()
            }
            do {
                if replacesPending {
                    try await compare(
                        "Pairing another project deletes the previous one’s tasks from this app, including what you have not sent.",
                        replacing: true
                    )
                    try Task.checkCancellation()
                    guard courier.pairing == .revoked else { throw CancellationError() }
                }
                let reference: String
                if let digits = PairingCode(code) {
                    #if DEBUG && WINK_ENGINE_LAB
                    let exchange = try PairingExchange(labCode: digits, loopback: origin)
                    #else
                    let exchange = try PairingExchange(code: digits, relay: origin)
                    #endif
                    reference = try await exchange.resolve(model: name) { number in try await self.compare(number) }
                } else {
                    #if DEBUG && WINK_ENGINE_LAB
                    guard origin.hasPrefix("http://127.0.0.1:"), code.hasPrefix("WINK1-") else { throw CancellationError() }
                    reference = code
                    #else
                    throw CancellationError()
                    #endif
                }
                try Task.checkCancellation()
                let previous = ChannelRecord.owner(of: courier.record.root)
                if previous == nil { try Self.requireEmpty(courier.record.root) }
                let marker = link.appendingPathComponent("transition.json")
                let transition = Transition(origin: origin, previous: previous)
                try JSONEncoder().encode(transition).write(to: marker, options: .winkAtomic)
                try await courier.pair(reference, relay: origin, name: name, link: link, keys: keys)
                await awaitCertificate()
                completeTransition()
            } catch { self.error("pair") }
        }
    }

    func compare(_ number: String, replacing: Bool = false) async throws {
        let attempt = UUID().uuidString
        try await withTaskCancellationHandler {
            try Task.checkCancellation()
            try await withCheckedThrowingContinuation { continuation in
                confirmation = (attempt, continuation)
                Self.emit(id, replacing ? "replace" : "confirm", "", attempt, number)
            }
        } onCancel: {
            Task { @MainActor in self.confirm(attempt, false) }
        }
    }

    func confirm(_ attempt: String, _ approved: Bool) {
        guard let (key, continuation) = confirmation, key == attempt else { return }
        confirmation = nil
        if approved { continuation.resume() } else { continuation.resume(throwing: CancellationError()) }
    }
}
#endif
