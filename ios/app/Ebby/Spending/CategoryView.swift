import SwiftUI

/// One category in a pay month: who the money went to, then every payment.
struct CategoryView: View {
    let category: Category
    let month: String
    @State private var editing: CategoryScreen?

    var body: some View {
        Screen(load: { try await $0.get("/api/phone/category?category=\(category.id)&month=\(month)", as: CategoryScreen.self) }) { c in
            List {
                Section {
                    Hero(caption: "\(c.category.label) in \(Day.month(c.month))", number: Money.whole(c.total), sentence: sentence(c))
                }
                if c.canBudget {
                    Section {
                        Button { editing = c } label: {
                            LabeledContent {
                                Text(c.budget.map { "\(Money.whole($0)) a month" } ?? "None").foregroundStyle(Color.accentColor)
                            } label: {
                                Text("Budget").foregroundStyle(.primary)
                            }
                        }
                        .tint(.primary)
                    } footer: {
                        Text(c.budgetSet ? "Set by you. The rest of the month's money is shared among the other categories."
                                         : "Automatic: a share of what's left after bills and what you keep.")
                    }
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
        .sheet(item: $editing) { c in BudgetSheet(c: c) }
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

extension CategoryScreen: Identifiable { var id: String { category.id + month } }

/// Sets a category's monthly budget, or gives it back to the automatic split.
private struct BudgetSheet: View {
    @Environment(API.self) private var api
    @Environment(\.dismiss) private var dismiss
    let c: CategoryScreen
    @State private var amount: Double?
    @State private var error: String?
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    // A plain number: a currency format rewrites the field on every key.
                    HStack {
                        TextField("Amount", value: $amount, format: .number.precision(.fractionLength(0)).grouping(.never))
                            .keyboardType(.numberPad)
                            .focused($focused)
                        Text("€").foregroundStyle(.secondary)
                    }
                    .font(.largeTitle.weight(.semibold))
                } header: {
                    Text("\(c.category.label) each month")
                } footer: {
                    Text(error ?? "The other categories share what's left. A usual month comes to \(Money.whole(c.usual)).")
                        .foregroundStyle(error == nil ? Color.secondary : Color.red)
                }
                if c.budgetSet {
                    Section {
                        Button("Back to automatic", role: .destructive) { Task { await save(nil) } }
                    }
                }
            }
            .navigationTitle("Budget")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save(amount) } }.disabled((amount ?? 0) <= 0)
                }
            }
            .onAppear { amount = c.budget; focused = true }
        }
        .presentationDetents([.medium])
    }

    private func save(_ value: Double?) async {
        do {
            _ = try await api.send("PUT", "/api/phone/budget", body: NewBudget(category: c.category.id, amount: value), as: CategoryScreen.self)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
