import Foundation
import Security
import WinkSealed

/// Where a device's private keys are kept, by its identifier: the keychain, or memory in a test.
struct RelayKeys: Sendable {
    /// Keeps the seeds of a new device, and never in place of others.
    let save: @Sendable (_ kid: String, _ seeds: Data) throws -> Void
    let read: @Sendable (_ kid: String) throws -> Data
    /// Deletes the seeds of a device, and returns whether none are left.
    var remove: @Sendable (_ kid: String) -> Bool = { _ in false }
}

// MARK: - The keychain

extension RelayKeys {
    static let keychain = RelayKeys(
        save: { kid, seeds in
            var item = query(for: kid)
            // They stay on this device, and are read only while it is unlocked.
            item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            item[kSecValueData as String] = seeds
            guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw SealError.badKey }
        },
        read: { kid in
            var item = query(for: kid)
            item[kSecReturnData as String] = true
            var result: CFTypeRef?
            let status = SecItemCopyMatching(item as CFDictionary, &result)
            guard status == errSecSuccess, let seeds = result as? Data else { throw SealError.badKey }
            return seeds
        },
        remove: { kid in
            let status = SecItemDelete(query(for: kid) as CFDictionary)
            return status == errSecSuccess || status == errSecItemNotFound
        }
    )

    private static func query(for kid: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: LocalNames.keychain,
            kSecAttrAccount as String: kid,
        ]
    }
}
