#if os(iOS)
import Foundation

/// The follow-ups that the user ticked.
///
/// They stay on this device, for its channel.
///
/// Each one goes with what had been said in it, and it is a follow-up again when there is anything else. The clock would not tell:
/// what the agent said while this device was away comes later, with an earlier time.
@MainActor
struct ResolvedFollowUps {
    private let key = "wink.resolved.heard." + (Wink.config.channel ?? "local")
    private var saidByID: [String: Set<String>]

    init() {
        let saved = UserDefaults.standard.dictionary(forKey: key) as? [String: [String]] ?? [:]
        saidByID = saved.mapValues(Set.init)
    }

    var ids: Set<String> { Set(saidByID.keys) }
    var isEmpty: Bool { saidByID.isEmpty }

    /// Whether the user ticked a task, and all of `said` had already been said in it by then.
    func contains(_ id: String, said: Set<String>) -> Bool {
        guard let saidThen = saidByID[id] else { return false }
        return said.isSubset(of: saidThen)
    }

    mutating func insert(_ id: String, said: Set<String>) {
        saidByID[id] = said
        save()
    }

    mutating func remove(_ ids: Set<String>) {
        saidByID = saidByID.filter { !ids.contains($0.key) }
        save()
    }

    mutating func removeAll() {
        saidByID = [:]
        UserDefaults.standard.removeObject(forKey: key)
    }

    private func save() {
        UserDefaults.standard.set(saidByID.mapValues { $0.sorted() }, forKey: key)
    }
}
#endif
