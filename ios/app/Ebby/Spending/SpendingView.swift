import SwiftUI

/// A pay month's free spending, biggest category first. Pull down to search every payment.
struct SpendingView: View {
    @Environment(API.self) private var api
    @State private var month: String?
    @State private var query = ""

    var body: some View {
        NavigationStack {
            Group {
                if query.trimmingCharacters(in: .whitespaces).count >= 2 {
                    SearchList(query: query)
                } else {
                    Screen(load: { [month] in
                        try await $0.get("/api/phone/spending" + (month.map { "?month=\($0)" } ?? ""), as: SpendingScreen.self)
                    }) { s in
                        SpendingContent(s: s)
                            .navigationTitle(Day.month(s.month))
                            .toolbar { stepper(s) }
                    }
                    .id(month ?? "now")
                }
            }
            .searchable(text: $query, prompt: "Payee or shop")
        }
    }

    @ToolbarContentBuilder private func stepper(_ s: SpendingScreen) -> some ToolbarContent {
        ToolbarItemGroup(placement: .topBarTrailing) {
            Button { month = s.prevMonth } label: { Image(systemName: "chevron.left") }
                .disabled(s.prevMonth == nil).accessibilityLabel("Month before")
            Button { month = s.nextMonth } label: { Image(systemName: "chevron.right") }
                .disabled(s.nextMonth == nil).accessibilityLabel("Month after")
        }
    }
}

private struct SpendingContent: View {
    let s: SpendingScreen

    var body: some View {
        List {
            Section {
                Hero(caption: s.partial ? "Spent so far" : "Spent in \(Day.month(s.month))", number: Money.whole(s.total), sentence: sentence)
            } footer: {
                Text("Bills, savings and money between your own accounts aren't in it.")
            }
            Section {
                let top = s.categories.map(\.amount).max() ?? 1
                ForEach(s.categories) { c in
                    NavigationLink { CategoryView(category: c.category, month: s.month) } label: {
                        CategoryRow(c: c, share: top > 0 ? c.amount / top : 0, partial: s.partial)
                    }
                }
            }
        }
    }

    private var sentence: String {
        let diff = s.total - s.usual
        let when = s.partial ? "a usual month by now" : "a usual month"
        if s.usual <= 0 { return "\(s.count) payments." }
        if abs(diff) < max(20, s.usual * 0.05) { return "About the same as \(when)." }
        return diff > 0 ? "\(Money.whole(diff)) more than \(when)." : "\(Money.whole(-diff)) less than \(when)."
    }
}

private struct CategoryRow: View {
    let c: CategoryTotal
    let share: Double
    let partial: Bool

    var body: some View {
        HStack(spacing: 12) {
            CategoryIcon(category: c.category)
            VStack(alignment: .leading, spacing: 5) {
                HStack(alignment: .firstTextBaseline) {
                    Text(c.category.label).lineLimit(1)
                    Spacer()
                    Text(Money.whole(c.amount)).monospacedDigit()
                }
                GeometryReader { g in
                    Capsule().fill(over ? Color.orange : Color.accentColor.opacity(0.5))
                        .frame(width: max(4, g.size.width * share), height: 4)
                }
                .frame(height: 4)
                Text(detail).font(.caption).foregroundStyle(over ? .orange : .secondary)
            }
        }
        .padding(.vertical, 2)
    }

    private var over: Bool { c.usual > 0 && c.amount - c.usual >= max(20, c.usual * 0.2) }

    private var detail: String {
        let count = c.count == 1 ? "1 payment" : "\(c.count) payments"
        return c.usual > 0 ? "\(count) · usually \(Money.whole(c.usual))\(partial ? " by now" : "")" : count
    }
}

/// Payments matching a search, newest first, across every month.
private struct SearchList: View {
    let query: String

    var body: some View {
        Screen(load: { [query] in try await $0.get("/api/phone/search?q=\(q(query))", as: SearchResults.self) }) { r in
            List {
                if r.items.isEmpty {
                    ContentUnavailableView.search(text: query)
                }
                ForEach(r.items) { p in
                    NavigationLink { PaymentView(id: p.id) } label: { PaymentRow(p: p, showDate: true) }
                }
                if r.more {
                    Text("Showing the latest \(r.items.count). Add a word to narrow it down.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
        }
        .id(query)
    }
}

struct PaymentRow: View {
    let p: Payment
    var showDate = false

    var body: some View {
        HStack(spacing: 12) {
            CategoryIcon(category: p.category)
            AmountRow(title: p.name, detail: showDate ? "\(Day.short(p.date)) · \(p.category.label)" : nil,
                      amount: p.amount < 0 ? "+" + Money.cents(-p.amount) : Money.cents(p.amount),
                      amountTint: p.amount < 0 ? .accentColor : .primary)
        }
    }
}
