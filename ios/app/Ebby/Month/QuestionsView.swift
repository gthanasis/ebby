import SwiftUI

/// The few things ebby can't tell on its own. Each card has ebby's guess as the filled button; one tap answers it
/// and it goes. Nothing waits on an answer.
struct QuestionsView: View {
    @Environment(API.self) private var api
    @State private var items: [Question]?
    @State private var busy: String?
    @State private var error: String?

    var body: some View {
        Group {
            if let items, items.isEmpty {
                ContentUnavailableView("Nothing to check", systemImage: "checkmark.circle",
                                       description: Text("ebby asks here when it can't tell something on its own."))
            } else if let items {
                List {
                    ForEach(items) { q in Section { card(q) } }
                    if let error { Text(error).foregroundStyle(.red).font(.footnote) }
                }
                .listSectionSpacing(14)
            } else {
                ProgressView()
            }
        }
        .navigationTitle("To check")
        .navigationBarTitleDisplayMode(.inline)
        .task { items = (try? await api.get("/api/phone/questions", as: Questions.self))?.items ?? [] }
    }

    private func card(_ q: Question) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(Money.whole(q.amount) + " a month")
                .font(.title2.weight(.semibold))
                .monospacedDigit()
            Text(q.title).font(.headline)
            Text(q.detail).font(.subheadline).foregroundStyle(.secondary)
            HStack {
                ForEach(q.choices) { c in
                    if c.primary {
                        Button(c.label) { Task { await answer(q, c) } }.buttonStyle(.borderedProminent)
                    } else {
                        Button(c.label) { Task { await answer(q, c) } }.buttonStyle(.bordered)
                    }
                }
            }
            .disabled(busy != nil)
            .padding(.top, 2)
        }
        .padding(.vertical, 6)
    }

    private func answer(_ q: Question, _ c: Question.Choice) async {
        busy = q.id
        defer { busy = nil }
        do {
            let left = try await api.send("POST", "/api/phone/answer", body: Answer(id: q.id, choice: c.id), as: Questions.self)
            withAnimation(.snappy) { items = left.items; error = nil }
        } catch {
            self.error = error.localizedDescription
        }
    }
}
