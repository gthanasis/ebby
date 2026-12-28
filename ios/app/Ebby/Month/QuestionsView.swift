import SwiftUI

/// The few things ebby can't tell on its own. Each card has ebby's guess as the filled button; one tap answers it
/// and it goes. Nothing waits on an answer. Below them, what ebby sorted by itself lately, each with Undo.
struct QuestionsView: View {
    @Environment(API.self) private var api
    @State private var items: [Question]?
    @State private var sorted: [AgentSorted] = []
    @State private var categories: [Category] = []
    @State private var busy: String?
    @State private var error: String?

    var body: some View {
        Group {
            if let items, items.isEmpty, sorted.isEmpty {
                ContentUnavailableView("Nothing to check", systemImage: "checkmark.circle",
                                       description: Text("ebby asks here when it can't tell something on its own."))
            } else if let items {
                List {
                    ForEach(items) { q in Section { card(q) } }
                    if !sorted.isEmpty {
                        Section {
                            ForEach(sorted) { s in sortedRow(s) }
                        } header: {
                            Text("Sorted for you")
                        } footer: {
                            Text("In the last 30 days. Undo puts the payee back in Other, and ebby won't sort it again.")
                        }
                    }
                    if let error { Text(error).foregroundStyle(.red).font(.footnote) }
                }
                .listSectionSpacing(14)
            } else {
                ProgressView()
            }
        }
        .navigationTitle("To check")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            async let qs = try? await api.get("/api/phone/questions", as: Questions.self)
            async let done = try? await api.get("/api/assistant/sorted", as: AgentSortedList.self)
            async let names = try? await api.get("/api/phone/categories", as: [Category].self)
            let (q, d, n) = await (qs, done, names)
            categories = n ?? []
            sorted = d?.items ?? []
            items = q?.items ?? []
        }
    }

    private func card(_ q: Question) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                // A question about one payment says which one first: whom, and when.
                if let payee = q.payee {
                    Text(q.date.map { "\(payee) · \(Day.short($0))" } ?? payee)
                        .font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                }
                // Bills come back every month; a one-off is one payment, a payee to sort its last 90 days. A change ebby
                // drafted says what it is in its title.
                if q.kind != "change" {
                    Text(q.kind == "bill" || q.kind == "same_bill" ? Money.whole(q.amount) + " a month" : Money.whole(q.amount))
                        .font(.title2.weight(.semibold))
                        .monospacedDigit()
                }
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

    /// A payee ebby moved, where to, and why.
    private func sortedRow(_ s: AgentSorted) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(s.service).lineLimit(1)
                Text("\(categories.first { $0.id == s.category }?.label ?? s.category) · \(s.reason)").font(.footnote).foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            Button("Undo") { Task { await undo(s) } }
                .buttonStyle(.bordered).buttonBorderShape(.capsule)
                .disabled(busy != nil)
        }
    }

    private func undo(_ s: AgentSorted) async {
        busy = s.service
        defer { busy = nil }
        do {
            let left = try await api.send("POST", "/api/assistant/sorted/undo", body: UndoSorted(service: s.service), as: AgentSortedList.self)
            withAnimation(.snappy) { sorted = left.items; error = nil }
        } catch {
            self.error = error.localizedDescription
        }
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
