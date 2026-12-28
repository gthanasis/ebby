import Charts
import SwiftUI

/// What each pay month kept: pay less bills and spending. The month still running shows where it's heading.
struct KeptView: View {
    var body: some View {
        NavigationStack {
            Screen(load: { try await $0.get("/api/phone/kept?months=11", as: KeptScreen.self) }) { k in
                KeptContent(k: k)
            }
            .navigationTitle("Kept")
        }
    }
}

private struct KeptContent: View {
    let k: KeptScreen

    var body: some View {
        List {
            Section {
                Hero(caption: k.finished == 1 ? "Kept in the last month" : "Kept in the last \(k.finished) months",
                     number: Money.whole(k.total), tint: k.total < 0 ? .red : .primary, sentence: sentence)
                chart
                    .frame(height: 150)
                    .padding(.vertical, 6)
            }
            Section {
                ForEach(k.months.reversed()) { m in
                    NavigationLink { StatementView(month: m.month) } label: {
                        if m.partial, let heading = m.projected {
                            AmountRow(title: Day.month(m.month), detail: "Still running · heading for", amount: Money.whole(heading),
                                      amountTint: heading < 0 ? .red : .secondary)
                        } else if m.leftOut == true {
                            AmountRow(title: Day.month(m.month), detail: "Left out", amount: Money.whole(m.kept), amountTint: .secondary)
                        } else {
                            AmountRow(title: Day.month(m.month), amount: Money.whole(m.kept), amountTint: m.kept < 0 ? .red : .primary)
                        }
                    }
                }
            } footer: {
                Text("Kept is your pay less bills and spending. Money into savings is kept; money between your own accounts isn't counted.")
            }
        }
    }

    private var sentence: String {
        var parts: [String] = []
        if let avg = k.average { parts.append("\(Money.whole(avg)) a month on average.") }
        if let goal = k.goal, goal > 0 { parts.append("Your goal is \(Money.whole(goal)) a month.") }
        return parts.joined(separator: " ")
    }

    private var chart: some View {
        Chart {
            ForEach(k.months) { m in
                let value = m.partial ? (m.projected ?? m.kept) : m.kept
                BarMark(x: .value("Month", m.month), y: .value("Kept", value))
                    .foregroundStyle(m.leftOut == true ? Color.secondary.opacity(0.3)
                        : value < 0 ? Color.red.opacity(m.partial ? 0.35 : 0.85) : Color.accentColor.opacity(m.partial ? 0.35 : 0.85))
                    .cornerRadius(3)
            }
            RuleMark(y: .value("Zero", 0)).foregroundStyle(.secondary.opacity(0.5))
            if let goal = k.goal, goal > 0 {
                RuleMark(y: .value("Goal", goal))
                    .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 3]))
                    .foregroundStyle(.secondary)
            }
        }
        .chartXAxis { AxisMarks { v in
            AxisValueLabel { if let key = v.as(String.self) { Text(Day.month(key, short: true)) } }
        } }
        .chartYAxis { AxisMarks(position: .trailing) { v in
            AxisGridLine()
            AxisValueLabel { if let d = v.as(Double.self) { Text(Money.whole(d)) } }
        } }
        .accessibilityLabel("What each month kept")
    }
}
