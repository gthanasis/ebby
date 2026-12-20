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
            // A one-off is one payment; the rest come back every month.
            Text(q.kind == "one_off" ? Money.whole(q.amount) : Money.whole(q.amount) + " a month")
                .font(.title2.weight(.semibold))
                .monospacedDigit()
            Text(q.title).font(.headline)
            Text(q.detail).font(.subheadline).foregroundStyle(.secondary)
            // Two answers sit side by side; three are stacked, full width, so none wraps.
            let layout = q.choices.count > 2 ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout())
            layout {
                ForEach(q.choices) { c in
                    let wide = q.choices.count > 2
                    if c.primary {
                        Button { Task { await answer(q, c) } } label: { Text(c.label).frame(maxWidth: wide ? .infinity : nil) }
                            .buttonStyle(.borderedProminent)
                    } else {
                        Button { Task { await answer(q, c) } } label: { Text(c.label).frame(maxWidth: wide ? .infinity : nil) }
                            .buttonStyle(.bordered)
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
