import SwiftUI

/// One payment: what it was, and its category, which can be changed for it alone or for every payment to its payee.
struct PaymentView: View {
    let id: String

    var body: some View {
        Screen(load: { [id] in try await $0.get("/api/payment?id=\(q(id))", as: PaymentDetail.self) }) { p in
            PaymentContent(p: p)
        }
        .navigationTitle("Payment")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct PaymentContent: View {
    @Environment(API.self) private var api
    let p: PaymentDetail
    @State private var categories: [Category] = []
    @State private var picked: Category?
    @State private var note: String?
    @State private var oneOff: String?
    @State private var asPay: Bool?

    var body: some View {
        List {
            Section {
                Hero(caption: p.name, number: p.amount < 0 ? Money.cents(-p.amount) : "+" + Money.cents(p.amount),
                     tint: p.amount < 0 ? .primary : .accentColor, sentence: Day.long(p.date) + (p.status == "PDNG" ? " · pending" : ""))
            }
            Section {
                LabeledContent("Account", value: account)
                if !p.description.isEmpty && p.description != p.name {
                    LabeledContent("The bank says", value: p.description)
                }
            }
            Section {
                if let commitment = p.commitment {
                    LabeledContent("Bill", value: commitment)
                } else {
                    Menu {
                        ForEach(categories) { c in
                            Button { picked = c } label: { Label(c.label, systemImage: c.symbol) }
                        }
                    } label: {
                        LabeledContent {
                            Text(current?.label ?? p.category).foregroundStyle(Color.accentColor)
                        } label: {
                            Text("Category").foregroundStyle(.primary)
                        }
                    }
                    .tint(.primary)
                }
            } footer: {
                if let note { Text(note) }
                else if p.commitment != nil { Text("A bill's payments are taken out first and never count as spending.") }
            }
            if let counts = p.countsAsPay {
                Section {
                    Toggle("Count as pay", isOn: Binding(get: { asPay ?? counts }, set: { on in Task { await setAsPay(on) } }))
                } footer: {
                    Text("Kept counts it as pay. Pay sent on from a bank ebby doesn't see comes in as a transfer: switch it on.")
                }
            }
            if p.commitment == nil && p.amount < 0 {
                Section {
                    Menu {
                        ForEach(Self.paidFrom, id: \.id) { o in
                            Button(o.label) { Task { await setOneOff(o.id) } }
                        }
                    } label: {
                        LabeledContent {
                            Text(Self.paidFrom.first { $0.id == (oneOff ?? p.oneOff ?? "no") }?.label ?? "").foregroundStyle(Color.accentColor)
                        } label: {
                            Text("Paid from").foregroundStyle(.primary)
                        }
                    }
                    .tint(.primary)
                } footer: {
                    if (oneOff ?? p.oneOff) == "savings" {
                        Text("A one-off: still spending, but not in this month's budget or what it kept.")
                    } else if (oneOff ?? p.oneOff) == "pay" {
                        Text("A one-off: still spending, but not in this month's budget.")
                    }
                }
            }
        }
        .task { categories = (try? await api.get("/api/phone/categories", as: [Category].self)) ?? [] }
        .confirmationDialog("Move to \(picked?.label ?? "")", isPresented: .init(get: { picked != nil }, set: { if !$0 { picked = nil } }),
                            titleVisibility: .visible, presenting: picked) { c in
            if let merchant = p.merchant, !merchant.isEmpty {
                Button("Every payment to \(p.name)") { Task { await move(c, all: true) } }
            }
            Button("Just this one") { Task { await move(c, all: false) } }
        }
    }

    private var current: Category? { categories.first { $0.id == p.category } }

    private static let paidFrom = [(id: "no", label: "This month's budget"), (id: "pay", label: "This month's pay, a one-off"),
                                   (id: "savings", label: "Savings, a one-off")]

    private func setOneOff(_ value: String) async {
        do {
            _ = try await api.send("PUT", "/api/payment/one-off", body: OneOffAnswer(id: p.id, oneOff: value), as: PaymentDetail.self)
            oneOff = value
        } catch {
            note = error.localizedDescription
        }
    }

    private func setAsPay(_ on: Bool) async {
        do {
            _ = try await api.send("PUT", "/api/payment/as-pay", body: AsPayAnswer(id: p.id, asPay: on), as: PaymentDetail.self)
            asPay = on
        } catch {
            note = error.localizedDescription
        }
    }

    private var account: String {
        [p.account.name, p.account.last4.map { "··\($0)" }].compactMap { $0 }.joined(separator: " ")
    }

    private func move(_ c: Category, all: Bool) async {
        do {
            let r = try await api.send("PUT", "/api/transactions/\(q(p.id))/category",
                                       body: NewCategory(category: c.id, allFromMerchant: all), as: CategoryMove.self)
            note = all ? "Every payment to \(p.name) is now \(c.label)." : r.others > 0 ? "Moved. \(r.others) other payments to \(p.name) stay where they were." : "Moved."
        } catch {
            note = error.localizedDescription
        }
        picked = nil
    }
}
