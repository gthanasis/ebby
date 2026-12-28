import Foundation
import Security

/// The sign-in token for each server, in the Keychain: never in UserDefaults, never in a backup to another device.
/// Kept in the shared access group (Shared.accessGroup), so the widget can read it too.
enum Keychain {
    private static let session = "com.thanasis.ebby.session"
    private static let settings = "com.thanasis.ebby.settings"

    static func token(for server: String) -> String? { read(session, server) }
    static func set(_ token: String?, for server: String) { write(session, server, token) }

    /// A token saved before the widget, in the app's own access group, moves to the shared one.
    static func share(for server: String) {
        if let token = token(for: server) { set(token, for: server) }
    }

    /// Plain settings the widget needs too, such as the server's address.
    static func setting(_ key: String) -> String? { read(settings, key) }
    static func setSetting(_ key: String, _ value: String?) { write(settings, key, value) }

    private static func read(_ service: String, _ account: String) -> String? {
        var query = base(service, account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private static func write(_ service: String, _ account: String, _ value: String?) {
        SecItemDelete(base(service, account) as CFDictionary)
        guard let value else { return }
        var item = base(service, account)
        item[kSecValueData as String] = Data(value.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        if let group = Shared.accessGroup { item[kSecAttrAccessGroup as String] = group }
        SecItemAdd(item as CFDictionary, nil)
    }

    private static func base(_ service: String, _ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }
}
