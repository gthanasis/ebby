import SwiftUI

/// A pay month's bottom line: pay − bills − spending = kept. Pay opens what came in, to say what was pay; a month ebby
/// can't get right can be left out of Kept's total.
struct StatementView: View {
    @Environment(API.self) private var api
    let month: String
    @State private var note: String?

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
                    NavigationLink { PayView(month: s.month) } label: {
                        HStack(alignment: .firstTextBaseline) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Pay")
                                if s.pay <= 0 {
                                    Text("No pay seen. Tap to say what was pay.").font(.footnote).foregroundStyle(.orange)
                                }
                            }
                            Spacer()
                            Text(Money.signed(s.pay)).monospacedDigit().foregroundStyle(.secondary)
                        }
                    }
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
                if !s.partial, s.leftOut != nil {
                    Section {
                        Toggle("Leave this month out", isOn: Binding(get: { s.leftOut == true }, set: { out in Task { await leaveOut(out) } }))
                    } footer: {
                        Text(note ?? "For a month ebby can't get right: it stays here, but isn't in Kept's total or average.")
                    }
                }
            }
        }
        .navigationTitle(Day.month(month))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func leaveOut(_ out: Bool) async {
        do {
            _ = try await api.send("PUT", "/api/phone/left-out", body: LeftOutAnswer(month: month, leftOut: out), as: Statement.self)
            note = nil
        } catch {
            note = error.localizedDescription
        }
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
