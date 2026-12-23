import AuthenticationServices
import SwiftUI

/// Signing in: the server's own Google sign-in in the system sheet, which hands back a session for this phone. The
/// server's address comes first, since each install is its own.
struct SignInView: View {
    @Environment(API.self) private var api
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var server = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("ebby").font(.largeTitle.weight(.bold))
                        Text("Every bank in one place, and what's left to spend until payday.")
                            .foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 8)
                }
                Section {
                    TextField("https://ebby.example.com", text: $server)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                } header: {
                    Text("Your ebby")
                } footer: {
                    Text("The address of the ebby your banks are connected to. Whoever runs it adds you as a person first.")
                }
                Section {
                    Button {
                        Task { await signIn() }
                    } label: {
                        HStack {
                            Spacer()
                            if busy { ProgressView() } else { Text("Sign in with Google").fontWeight(.semibold) }
                            Spacer()
                        }
                    }
                    .disabled(busy || server.isEmpty)
                } footer: {
                    if let error { Text(error).foregroundStyle(.red) }
                }
            }
            .onAppear { server = api.server }
        }
    }

    private func signIn() async {
        busy = true
        defer { busy = false }
        error = nil
        if server != api.server { api.server = server }
        guard let url = api.signInURL else { error = "That address doesn't look right."; return }
        do {
            let back = try await webAuthenticationSession.authenticate(using: url, callbackURLScheme: "ebby", preferredBrowserSession: .ephemeral)
            let answer = Dictionary(uniqueKeysWithValues: (URLComponents(string: "x:?" + (back.fragment ?? ""))?.queryItems ?? [])
                .map { ($0.name, $0.value ?? "") })
            if let token = answer["token"], !token.isEmpty {
                api.signedIn(token)
            } else if answer["error"] == "not_allowed" {
                error = "\(answer["email"] ?? "That account") isn't one of this ebby's people. Ask whoever runs it to add you."
            } else {
                error = "Sign-in didn't finish. Try again."
            }
        } catch ASWebAuthenticationSessionError.canceledLogin {
        } catch {
            self.error = error.localizedDescription
        }
    }
}
