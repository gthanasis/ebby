import SwiftUI

/// What to keep each month, the one goal on top, and where this phone gets its numbers from. Banks and payday are set
/// up on the web for now.
struct SettingsView: View {
    @Environment(API.self) private var api
    @Environment(\.dismiss) private var dismiss
    @State private var server = ""
    @State private var keep: Double?
    @State private var keptGoal: Double?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack {
                        TextField("Amount", value: $keep, format: .number.precision(.fractionLength(0)).grouping(.never))
                            .keyboardType(.numberPad)
                        Text("€").foregroundStyle(.secondary)
                    }
                } header: {
                    Text("Keep each month")
                } footer: {
                    Text(error ?? "What's left to spend is your pay less bills and this. Category budgets share the rest, unless you set one.")
                        .foregroundStyle(error == nil ? Color.secondary : Color.red)
                }
                Section {
                    TextField("https://ebby.example.com", text: $server)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                        .onSubmit { api.server = server }
                } header: {
                    Text("Your ebby")
                } footer: {
                    Text("The address of the ebby server your banks are connected to.")
                }
                if api.token != nil {
                    Section {
                        Button("Sign out", role: .destructive) { Task { await api.signOut(); dismiss() } }
                    }
                }
                Section {
                    if let url = URL(string: api.server) {
                        Link(destination: url) { Label("Open ebby on the web", systemImage: "safari") }
                    }
                } footer: {
                    Text("Connect banks and set your payday on the web. The phone shows and asks; your server does the sums.")
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { Task { await done() } }
                }
            }
            .onAppear { server = api.server }
            .task {
                keptGoal = try? await api.get("/api/phone/month", as: MonthScreen.self).kept.goal
                keep = keptGoal
            }
        }
    }

    private func done() async {
        if let keep, keep != keptGoal {
            do {
                _ = try await api.send("PUT", "/api/phone/keep", body: NewKeep(keep: keep), as: MonthScreen.self)
            } catch {
                self.error = error.localizedDescription
                return
            }
        }
        if server != api.server { api.server = server }
        dismiss()
    }
}
