import Foundation
import Observation
import WidgetKit

/// What went wrong talking to the server, in words a person can read.
enum APIError: LocalizedError, Equatable {
    /// The server answered with an error: `{ detail }`.
    case status(Int, String)
    /// No answer: offline, or the server is down.
    case offline

    var errorDescription: String? {
        switch self {
        case .status(_, let message): message
        case .offline: "Can't reach ebby. Check your connection, or the server address in Settings."
        }
    }
}

/// The phone's REST client for `/api/phone/*` (ios/docs/plan.md §6). Small on purpose: one request function and a
/// few typed helpers. Every write bumps `version`, so the screens on show load again.
@MainActor
@Observable
final class API {
    nonisolated static let defaultServer = Shared.defaultServer

    /// Goes up after every write: screens reload with `.task(id: api.version)`.
    private(set) var version = 0

    var server: String {
        didSet {
            Shared.server = server.trimmingCharacters(in: .whitespaces)
            token = Keychain.token(for: base)
            needsSignIn = false
            version += 1
            WidgetCenter.shared.reloadAllTimelines()
        }
    }

    /// This server's session, from signing in with Google (nil for a local server that needs none).
    private(set) var token: String?
    /// The server turned a request away: show the sign-in screen.
    private(set) var needsSignIn = false

    init() {
        server = Shared.server
        Shared.server = server
        Keychain.share(for: Shared.base(server))
        token = Keychain.token(for: base)
    }

    /// The server's address with no trailing slash.
    var base: String { Shared.base(server) }

    /// Where the sign-in sheet starts: the server's own Google sign-in, ending back in the app.
    var signInURL: URL? { URL(string: base + "/auth/google?app=ios") }

    /// Keeps the token the sign-in sheet handed back, and loads everything again as that person.
    func signedIn(_ token: String) {
        Keychain.set(token, for: base)
        self.token = token
        needsSignIn = false
        version += 1
        WidgetCenter.shared.reloadAllTimelines()
    }

    /// Ends this phone's session on the server, then forgets it here.
    func signOut() async {
        if token != nil { _ = try? await request("POST", "/auth/logout") }
        Keychain.set(nil, for: base)
        token = nil
        needsSignIn = true
        WidgetCenter.shared.reloadAllTimelines()
    }

    @ObservationIgnored private let session: URLSession = {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 30
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: config)
    }()

    private func urlRequest(_ method: String, _ path: String, body: Data?) throws -> URLRequest {
        guard let url = URL(string: base + path) else { throw APIError.status(0, "That server address doesn't look right.") }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = body
        if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        // Signed in: the session goes as a bearer token. A local server without sign-in checks writes come from its
        // own origin, and the phone is that origin's app.
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        request.setValue(base, forHTTPHeaderField: "Origin")
        return request
    }

    private func request(_ method: String, _ path: String, body: Data? = nil) async throws -> Data {
        let request = try urlRequest(method, path, body: body)
        let data: Data, response: URLResponse
        do { (data, response) = try await session.data(for: request) } catch { throw APIError.offline }
        guard let http = response as? HTTPURLResponse else { throw APIError.offline }
        if http.statusCode == 401 && path.hasPrefix("/api/") { needsSignIn = true }
        guard (200..<300).contains(http.statusCode) else {
            let detail = (try? JSONDecoder().decode(Detail.self, from: data))?.detail
            throw APIError.status(http.statusCode, detail ?? "The server said no (\(http.statusCode)).")
        }
        return data
    }

    func get<T: Decodable>(_ path: String, as: T.Type = T.self) async throws -> T {
        try JSON.decoder.decode(T.self, from: try await request("GET", path))
    }

    /// A write. The screens reload once it's done.
    func send<T: Decodable, B: Encodable>(_ method: String, _ path: String, body: B, as: T.Type = T.self) async throws -> T {
        let data = try await request(method, path, body: try JSON.encoder.encode(body))
        version += 1
        return try JSON.decoder.decode(T.self, from: data)
    }

    /// A write answered as server-sent events, each handed on as it arrives: the chat with ebby, word by word.
    func events<T: Decodable, B: Encodable>(_ path: String, body: B, as: T.Type = T.self, each: (T) -> Void) async throws {
        var request = try urlRequest("POST", path, body: try JSON.encoder.encode(body))
        request.timeoutInterval = 120
        let bytes: URLSession.AsyncBytes, response: URLResponse
        do { (bytes, response) = try await session.bytes(for: request) } catch { throw APIError.offline }
        guard let http = response as? HTTPURLResponse else { throw APIError.offline }
        if http.statusCode == 401 { needsSignIn = true }
        guard (200..<300).contains(http.statusCode) else { throw APIError.status(http.statusCode, "The server said no (\(http.statusCode)).") }
        do {
            for try await line in bytes.lines where line.hasPrefix("data:") {
                let json = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
                if let event = try? JSON.decoder.decode(T.self, from: Data(json.utf8)) { each(event) }
            }
        } catch { throw APIError.offline }
        version += 1
    }

    private struct Detail: Decodable { let detail: String }
}

enum JSON {
    static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        return d
    }()
    static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.keyEncodingStrategy = .convertToSnakeCase
        return e
    }()
}

/// Puts a value into a URL query safely: payment ids and payee names hold any character.
func q(_ value: String) -> String {
    value.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? value
}
