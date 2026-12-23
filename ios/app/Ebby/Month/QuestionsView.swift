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
            VStack(alignment: .leading, spacing: 2) {
                // A question about one payment says which one first: whom, and when.
                if let payee = q.payee {
                    Text(q.date.map { "\(payee) · \(Day.short($0))" } ?? payee)
                        .font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                }
                // A one-off is one payment; the rest come back every month.
                Text(q.kind == "one_off" ? Money.whole(q.amount) : Money.whole(q.amount) + " a month")
                    .font(.title2.weight(.semibold))
                    .monospacedDigit()
            }
            Text(q.title).font(.headline)
            Text(q.detail).font(.subheadline).foregroundStyle(.secondary)
            // Two short answers sit side by side. More, or answers that say what they change, stack full width.
            let wide = q.choices.count > 2 || q.choices.contains { $0.hint != nil }
            let layout = wide ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout())
            layout {
                ForEach(q.choices) { c in
                    if c.primary {
                        Button { Task { await answer(q, c) } } label: { choice(c, wide: wide) }
                            .buttonStyle(.borderedProminent)
                    } else {
                        Button { Task { await answer(q, c) } } label: { choice(c, wide: wide) }
                            .buttonStyle(.bordered)
                    }
                }
            }
            .buttonBorderShape(wide ? .roundedRectangle(radius: 14) : .capsule)
            .disabled(busy != nil)
            .padding(.top, 2)
        }
        .padding(.vertical, 6)
    }

    /// An answer, and under it what choosing it changes.
    private func choice(_ c: Question.Choice, wide: Bool) -> some View {
        VStack(spacing: 2) {
            Text(c.label).fontWeight(c.hint == nil ? .regular : .semibold)
            if let hint = c.hint {
                Text(hint).font(.footnote).opacity(0.8)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: wide ? .infinity : nil)
        .padding(.vertical, c.hint == nil ? 0 : 4)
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
