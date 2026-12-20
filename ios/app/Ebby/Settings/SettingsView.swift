import SwiftUI

/// Where this phone gets its numbers from. Banks, payday and the plan are set up on the web for now.
struct SettingsView: View {
    @Environment(API.self) private var api
    @Environment(\.dismiss) private var dismiss
    @State private var server = ""

    var body: some View {
        NavigationStack {
            Form {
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
                Section {
                    if let url = URL(string: api.server) {
                        Link(destination: url) { Label("Open ebby on the web", systemImage: "safari") }
                    }
                } footer: {
                    Text("Connect banks, set your payday and what to keep each month on the web. The phone shows and asks; your server does the sums.")
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        if server != api.server { api.server = server }
                        dismiss()
                    }
                }
            }
            .onAppear { server = api.server }
        }
    }
}
