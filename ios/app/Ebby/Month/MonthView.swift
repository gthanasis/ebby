import SwiftUI

/// The first screen: what's left to spend until payday. Under it one line each for bills, what the month is keeping,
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
                if let left = m.left {
                    BudgetBar(spent: left.spent, budget: left.budget, today: progress)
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
                Hero(caption: "Left to spend", number: Money.whole(left.amount), tint: .accentColor,
                     sentence: "\(Money.whole(left.perDay)) a day for \(days), until payday on \(payday).")
            } else {
                Hero(caption: "Over this month's budget", number: Money.whole(-left.amount), tint: .red,
                     sentence: "You've spent \(Money.whole(left.spent)) of \(Money.whole(left.budget)). Payday is in \(days), on \(payday).")
            }
        } else {
            Hero(caption: "Spent this month", number: Money.whole(m.spent),
                 sentence: "Set what to keep each month on the web, and ebby works out what's left to spend.")
        }
    }

    private var progress: Double {
        guard let a = Day.date(m.start), let b = Day.date(m.end), let t = Day.date(m.today) else { return 0 }
        return min(1, max(0, (t.timeIntervalSince(a) + 86_400) / b.timeIntervalSince(a)))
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
