import SwiftUI

/// What ebby remembers: what you told it, and what it learned from your answers and undos. It reads all of it every
/// time it sorts or answers; swipe a line away to forget it.
struct MemoryView: View {
    @Environment(API.self) private var api
    @State private var lines: [MemoryLine]?
    @State private var draft = ""
    @State private var error: String?

    var body: some View {
        List {
            if let lines {
                let told = lines.filter { $0.source != "learned" }
                let learned = lines.filter { $0.source == "learned" }
                Section {
                    ForEach(told) { Text($0.text) }
                        .onDelete { at in Task { await forget(at.map { told[$0] }) } }
                    HStack(spacing: 12) {
                        Image(systemName: "plus").foregroundStyle(Color.accentColor)
                        TextField("Tell ebby something", text: $draft)
                            .submitLabel(.done)
                            .onSubmit { Task { await add() } }
                    }
                } header: {
                    Text("What you told it")
                } footer: {
                    if learned.isEmpty { Text("ebby reads these every time it sorts or answers.") }
                }
                if !learned.isEmpty {
                    Section {
                        ForEach(learned) { Text($0.text) }
                            .onDelete { at in Task { await forget(at.map { learned[$0] }) } }
                    } header: {
                        Text("What it learned from you")
                    } footer: {
                        Text("From your answers and undos. ebby reads all of these every time it sorts or answers. Swipe left to forget one.")
                    }
                }
            }
            if let error { Text(error).font(.footnote).foregroundStyle(.red) }
        }
        .overlay { if lines == nil && error == nil { ProgressView() } }
        .navigationTitle("What ebby remembers")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            do { lines = try await api.get("/api/assistant/memory", as: [MemoryLine].self) } catch { self.error = error.localizedDescription }
        }
    }

    private func add() async {
        let text = draft.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty else { return }
        do {
            let next = try await api.send("POST", "/api/assistant/memory", body: MemoryIn(text: text, service: nil), as: [MemoryLine].self)
            withAnimation { lines = next }
            draft = ""; error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func forget(_ gone: [MemoryLine]) async {
        do {
            for line in gone {
                let next = try await api.send("DELETE", "/api/assistant/memory/\(line.id)", body: NoBody(), as: [MemoryLine].self)
                withAnimation { lines = next }
            }
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}
