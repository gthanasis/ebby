import SwiftUI

/// Every bill this pay month: what's still to come (late first), what's paid, and what's put aside for the ones paid
/// every few months. Payments that look like bills can be added in one tap.
struct BillsView: View {
    let month: String

    var body: some View {
        Screen(load: { try await $0.get("/api/phone/bills?month=\(month)", as: BillsScreen.self) }) { b in
            BillsContent(b: b)
        }
        .navigationTitle("Bills")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct BillsContent: View {
    @Environment(API.self) private var api
    let b: BillsScreen
    @State private var adding: String?

    var body: some View {
        List {
            Section {
                Hero(caption: "Left to pay this month", number: b.left > 0 ? Money.whole(b.left) : "All paid",
                     tint: b.left > 0 ? .primary : .accentColor, sentence: "\(b.paidCount) paid · \(b.toComeCount) to come")
            }
            let toCome = b.items.filter { $0.status == .toCome || $0.status == .late }
            if !toCome.isEmpty {
                Section("To come") { ForEach(toCome) { BillRow(bill: $0) } }
            }
            let paid = b.items.filter { $0.status == .paid }
            if !paid.isEmpty {
                Section("Paid") { ForEach(paid) { BillRow(bill: $0) } }
            }
            let aside = b.items.filter { $0.status == .setAside }
            if !aside.isEmpty {
                Section {
                    ForEach(aside) { BillRow(bill: $0) }
                } header: {
                    Text("Paid every few months")
                } footer: {
                    Text("Each counts its monthly share, so the month it's paid reads like any other.")
                }
            }
            if !b.suggested.isEmpty {
                Section {
                    ForEach(b.suggested) { s in
                        HStack {
                            AmountRow(title: s.name, detail: "about \(Money.whole(s.monthly)) a month", amount: "")
                            Button(adding == s.question ? "Adding…" : "Add") { Task { await add(s) } }
                                .buttonStyle(.bordered)
                                .disabled(adding != nil)
                        }
                    }
                } header: {
                    Text("Looks like a bill")
                } footer: {
                    Text("Bills are taken out first, so they never count as spending.")
                }
            }
        }
    }

    private func add(_ s: BillsScreen.Suggested) async {
        adding = s.question
        _ = try? await api.send("POST", "/api/phone/answer", body: Answer(id: s.question, choice: "yes"), as: Questions.self)
        adding = nil
    }
}

private struct BillRow: View {
    let bill: Bill

    var body: some View {
        AmountRow(title: bill.name, detail: detail, detailTint: tint, amount: Money.whole(bill.amount))
    }

    private var detail: String {
        switch bill.status {
        case .paid:
            let on = bill.paidOn.map { "Paid \(Day.short($0))" } ?? "Paid"
            return bill.overUsual ? "\(on) · usually \(Money.whole(bill.usual))" : on
        case .toCome:
            return bill.dueOn.map { "Around \(Day.short($0))" } ?? "No payment seen yet"
        case .late:
            return bill.usualDay.map { "Late · usually \(Day.ordinal($0))" } ?? "Late"
        case .setAside:
            let next = [bill.nextAmount.map(Money.whole), bill.nextDate.map(Day.short)].compactMap { $0 }.joined(separator: " on ")
            return "\(Money.whole(bill.setAside ?? 0)) put aside · \(next)"
        }
    }

    private var tint: Color {
        switch bill.status {
        case .late: .red
        case .paid where bill.overUsual: .orange
        default: .secondary
        }
    }
}
