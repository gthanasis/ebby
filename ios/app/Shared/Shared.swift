import Foundation

/// What the app and its widget share, through the Keychain's shared access group: the server's address and, in
/// Keychain.swift, the sign-in token. A Keychain group needs nothing more of the signing than the app already has.
enum Shared {
    static let serverKey = "server"
    // The local demo server, for the Simulator only: a phone has no server of its own on localhost.
    #if DEBUG && targetEnvironment(simulator)
    static let defaultServer = "http://localhost:8010"
    #else
    static let defaultServer = ""
    #endif

    /// "TEAMID.com.thanasis.ebby.shared": the team prefix comes from each bundle's Info.plist, filled in at build time.
    static var accessGroup: String? {
        (Bundle.main.object(forInfoDictionaryKey: "AppIdentifierPrefix") as? String).map { $0 + "com.thanasis.ebby.shared" }
    }

    /// The server's address as the person set it in the app. Read from the app's own settings before the widget
    /// existed, so an older install keeps its server.
    static var server: String {
        get { Keychain.setting(serverKey) ?? UserDefaults.standard.string(forKey: serverKey) ?? defaultServer }
        set { Keychain.setSetting(serverKey, newValue) }
    }

    /// The server's address with no trailing slash.
    static func base(_ server: String) -> String { server.trimmingCharacters(in: CharacterSet(charactersIn: "/ ")) }
}
