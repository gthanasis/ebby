import Foundation
import Observation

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
    private static let serverKey = "server"
    #if DEBUG
    nonisolated static let defaultServer = "http://localhost:8010"
    #else
    nonisolated static let defaultServer = ""
    #endif

    /// Goes up after every write: screens reload with `.task(id: api.version)`.
    private(set) var version = 0

    var server: String {
        didSet { UserDefaults.standard.set(server.trimmingCharacters(in: .whitespaces), forKey: Self.serverKey); version += 1 }
    }

    init() {
        server = UserDefaults.standard.string(forKey: Self.serverKey) ?? Self.defaultServer
    }

    @ObservationIgnored private let session: URLSession = {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 30
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: config)
    }()

    private func request(_ method: String, _ path: String, body: Data? = nil) async throws -> Data {
        let base = server.trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
        guard let url = URL(string: base + path) else { throw APIError.status(0, "That server address doesn't look right.") }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = body
        if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        // The server's sign-in check wants writes from its own origin; the phone is that origin's app.
        request.setValue(base, forHTTPHeaderField: "Origin")
        let data: Data, response: URLResponse
        do { (data, response) = try await session.data(for: request) } catch { throw APIError.offline }
        guard let http = response as? HTTPURLResponse else { throw APIError.offline }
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
