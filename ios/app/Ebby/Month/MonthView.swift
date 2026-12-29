import SwiftUI

/// The first screen: what can be spent each day until payday. Under it one line each for bills, what the month is keeping,
/// and the questions, when there are some.
struct MonthView: View {
    @State private var settings = false

    var body: some View {
        NavigationStack {
            Screen(load: { try await $0.get("/api/phone/month", as: MonthScreen.self) }) { m in
                MonthContent(m: m)
                    .navigationTitle(Day.month(m.month))
            }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { settings = true } label: { Image(systemName: "gearshape") }
                        .accessibilityLabel("Settings")
                }
            }
            .sheet(isPresented: $settings) { SettingsView() }
        }
    }
}

private struct MonthContent: View {
    let m: MonthScreen

    var body: some View {
        List {
            Section {
                hero
                if m.left != nil {
                    VStack(alignment: .leading, spacing: 8) {
                        DayDots(days: days, gone: days - m.daysLeft, over: (m.left?.amount ?? 0) < 0)
                        if let start = startedAt { Text(start).font(.subheadline).foregroundStyle(.secondary) }
                    }
                    .listRowSeparator(.hidden)
                    .padding(.bottom, 4)
                }
            }

            if m.questions > 0 {
                Section {
                    NavigationLink { QuestionsView() } label: {
                        Label {
                            Text(m.questions == 1 ? "1 thing to check" : "\(m.questions) things to check")
                        } icon: {
                            Image(systemName: "questionmark.circle.fill").foregroundStyle(.orange)
                        }
                    }
                }
            }

            Section {
                NavigationLink { BillsView(month: m.month) } label: {
                    AmountRow(title: "Bills", detail: line(m.bills), amount: m.bills.left > 0 ? "\(Money.whole(m.bills.left)) left" : "All paid",
                              amountTint: m.bills.left > 0 ? .primary : .accentColor)
                }
                if m.subscriptions.paidCount + m.subscriptions.toComeCount > 0 {
                    NavigationLink { BillsView(month: m.month, chosen: true) } label: {
                        AmountRow(title: "Subscriptions & memberships", detail: line(m.subscriptions),
                                  amount: m.subscriptions.left > 0 ? "\(Money.whole(m.subscriptions.left)) left" : "All paid",
                                  amountTint: m.subscriptions.left > 0 ? .primary : .accentColor)
                    }
                }
                NavigationLink { StatementView(month: m.month) } label: {
                    AmountRow(title: "Kept so far", detail: keptLine, amount: Money.whole(m.kept.soFar),
                              amountTint: m.kept.soFar < 0 ? .red : .primary)
                }
            }

            if !m.watch.isEmpty {
                Section("More than usual") {
                    ForEach(m.watch) { c in
                        NavigationLink { CategoryView(category: c.category, month: m.month) } label: {
                            HStack(spacing: 12) {
                                CategoryIcon(category: c.category)
                                AmountRow(title: c.category.label, detail: "usually \(Money.whole(c.usual)) by now", amount: Money.whole(c.amount))
                            }
                        }
                    }
                }
            }

            if !m.oneOffs.isEmpty {
                Section {
                    ForEach(m.oneOffs) { p in
                        NavigationLink { PaymentView(id: p.id) } label: {
                            HStack(spacing: 12) {
                                CategoryIcon(category: p.category)
                                AmountRow(title: p.name, detail: p.paidFrom == "savings" ? "Paid from savings" : "From this month's pay",
                                          amount: Money.whole(p.amount), amountTint: .secondary)
                            }
                        }
                    }
                } header: {
                    Text("One-offs")
                } footer: {
                    Text("Still spending in their category, but not in what's left to spend.")
                }
            }

            Section {
            } footer: {
                Text(footer).frame(maxWidth: .infinity, alignment: .center)
            }
        }
    }

    @ViewBuilder private var hero: some View {
        let payday = Day.short(m.end)
        let days = m.daysLeft == 1 ? "today" : "\(m.daysLeft) days"
        if let left = m.left {
            if left.amount >= 0 {
                Hero(caption: "You can spend", number: "\(Money.whole(left.perDay)) a day", tint: .accentColor,
                     sentence: m.daysLeft == 1 ? "Today, until payday tomorrow · \(Money.whole(left.amount)) left."
                        : "For \(m.daysLeft) more days, until payday on \(payday) · \(Money.whole(left.amount)) left.")
            } else {
                Hero(caption: "Over this month's budget", number: Money.whole(-left.amount), tint: .red,
                     sentence: "You've spent \(Money.whole(left.spent)) of \(Money.whole(left.budget)). Payday is in \(days), on \(payday).")
            }
        } else {
            Hero(caption: "Spent this month", number: Money.whole(m.spent),
                 sentence: "Set up your pay on the web, and ebby works out what's left to spend.")
        }
    }

    /// Days in this pay month.
    private var days: Int {
        guard let a = Day.date(m.start), let b = Day.date(m.end) else { return max(1, m.daysLeft) }
        return max(m.daysLeft, Int((b.timeIntervalSince(a) / 86_400).rounded()))
    }

    /// What a day was worth when the month began: today's allowance above it means spending is under pace.
    private var startedAt: String? {
        guard let left = m.left, left.amount >= 0, m.daysLeft < days else { return nil }
        return "It was \(Money.whole(left.budget / Double(days))) a day when the month began."
    }

    private func line(_ due: MonthScreen.Bills) -> String {
        due.paidCount + due.toComeCount == 0 ? "None yet" : "\(due.paidCount) paid · \(due.toComeCount) to come"
    }

    private var keptLine: String? {
        guard let heading = m.kept.headingFor else { return nil }
        var line = "Heading for \(Money.whole(heading)) at payday"
        if let goal = m.kept.goal, goal > 0 { line += " · goal \(Money.whole(goal))" }
        return line
    }

    private var footer: String {
        let accounts = m.accounts == 1 ? "1 account" : "\(m.accounts) accounts"
        guard let updated = Day.updated(m.updatedAt) else { return "From \(accounts)" }
        return "\(updated) · from \(accounts)"
    }
}
