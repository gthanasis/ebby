import SwiftUI

/// One category in a pay month: who the money went to, then every payment.
struct CategoryView: View {
    let category: Category
    let month: String

    var body: some View {
        Screen(load: { try await $0.get("/api/phone/category?category=\(category.id)&month=\(month)", as: CategoryScreen.self) }) { c in
            List {
                Section {
                    Hero(caption: "\(c.category.label) in \(Day.month(c.month))", number: Money.whole(c.total), sentence: sentence(c))
                }
                if c.payees.count > 1 {
                    Section("Who") {
                        ForEach(c.payees) { p in
                            AmountRow(title: p.name, detail: p.count == 1 ? "once" : "\(p.count) times", amount: Money.whole(p.amount))
                        }
                    }
                }
                Section("Payments") {
                    ForEach(groups(c.payments), id: \.0) { day, payments in
                        ForEach(payments) { p in
                            NavigationLink { PaymentView(id: p.id) } label: {
                                AmountRow(title: p.name, detail: Day.short(day), amount: Money.cents(p.amount))
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle(category.label)
        .navigationBarTitleDisplayMode(.inline)
    }

    private func sentence(_ c: CategoryScreen) -> String {
        let count = c.count == 1 ? "1 payment" : "\(c.count) payments"
        guard c.usual > 0 else { return count + "." }
        return "\(count). A usual whole month comes to \(Money.whole(c.usual))."
    }

    private func groups(_ payments: [Payment]) -> [(String, [Payment])] {
        var out: [(String, [Payment])] = []
        for p in payments {
            if out.last?.0 == p.date { out[out.count - 1].1.append(p) } else { out.append((p.date, [p])) }
        }
        return out
    }
}
