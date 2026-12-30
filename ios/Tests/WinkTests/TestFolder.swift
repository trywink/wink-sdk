import Foundation

/// Where the tests write: a folder for each run, gone when it ends.
///
/// A run stopped halfway leaves its own, which goes with the next one.
let testFolder: URL = {
    let fm = FileManager.default
    let all = fm.temporaryDirectory.resolvingSymlinksInPath()
    let name = "wink-tests-"
    for old in (try? fm.contentsOfDirectory(atPath: all.path)) ?? [] where old.hasPrefix(name) {
        guard let run = pid_t(old.dropFirst(name.count)), run == getpid() || kill(run, 0) != 0 else { continue }
        try? fm.removeItem(at: all.appendingPathComponent(old))
    }
    let mine = all.appendingPathComponent("\(name)\(getpid())")
    do {
        try fm.createDirectory(at: mine, withIntermediateDirectories: true)
    } catch {
        fatalError("The tests have no folder to write in: \(error)")
    }
    atexit { try? FileManager.default.removeItem(at: testFolder) }
    return mine
}()
