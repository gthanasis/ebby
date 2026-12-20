import SwiftUI

/// A pay month's bottom line: pay − bills − spending = kept.
struct StatementView: View {
    let month: String

    var body: some View {
        Screen(load: { try await $0.get("/api/phone/statement?month=\(month)", as: Statement.self) }) { s in
            List {
                Section {
                    if s.partial, let heading = s.projected {
                        Hero(caption: "\(Day.month(s.month)) is heading for", number: Money.whole(heading), tint: heading < 0 ? .red : .primary,
                             sentence: "Kept \(Money.whole(s.kept)) so far, at payday on \(Day.short(s.end)) if spending goes on like this.")
                    } else {
                        Hero(caption: "Kept in \(Day.month(s.month))", number: Money.whole(s.kept), tint: s.kept < 0 ? .red : .primary,
                             sentence: goalLine(s))
                    }
                }
                Section {
                    line("Pay", s.pay)
                    line("Bills", -s.bills)
                    line("Spending", -s.spending)
                    HStack {
                        Text(s.partial ? "Kept so far" : "Kept").fontWeight(.semibold)
                        Spacer()
                        Text(Money.signed(s.kept)).fontWeight(.semibold).monospacedDigit().foregroundStyle(s.kept < 0 ? .red : .primary)
                    }
                } header: {
                    Text("\(Day.short(s.start)) to \(Day.short(Day.before(s.end)))")
                } footer: {
                    Text(footer(s))
                }
            }
        }
        .navigationTitle(Day.month(month))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func line(_ title: String, _ value: Double) -> some View {
        HStack {
            Text(title)
            Spacer()
            Text(Money.signed(value)).monospacedDigit().foregroundStyle(.secondary)
        }
    }

    private func footer(_ s: Statement) -> String {
        var text = "Bills paid every few months count at their monthly share. Money between your own accounts isn't in any line."
        if s.fromSavings > 0 {
            text = "\(Money.whole(s.fromSavings)) of one-offs paid from savings isn't in Spending: this month's pay didn't cover it. " + text
        }
        return text
    }

    private func goalLine(_ s: Statement) -> String? {
        guard let goal = s.goal, goal > 0 else { return "Pay, less bills and spending." }
        return s.kept >= goal ? "Goal \(Money.whole(goal)): reached." : "Goal \(Money.whole(goal)): \(Money.whole(goal - s.kept)) short."
    }
}
