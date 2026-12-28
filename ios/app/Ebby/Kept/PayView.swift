import SwiftUI

/// Everything that came in during a pay month, each with a switch for whether it was pay. Pay sent on from a bank ebby
/// doesn't see arrives as a transfer, so ebby can't count it until it's switched on here.
struct PayView: View {
    let month: String

    var body: some View {
        Screen(load: { [month] in try await $0.get("/api/phone/pay?month=\(month)", as: PayScreen.self) }) { p in
            PayContent(p: p)
        }
        .navigationTitle("Pay")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct PayContent: View {
    @Environment(API.self) private var api
    let p: PayScreen
    @State private var note: String?

    private static let groups = [("transfer", "From other accounts"), ("income", "Income"), ("other", "Refunds and the rest")]

    var body: some View {
        List {
            Section {
                Text("Switch on what was your pay. Pay sent on from a bank ebby doesn't see comes in as a transfer.")
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            if p.items.isEmpty {
                Section { Text("Nothing came in during \(Day.month(p.month)).").foregroundStyle(.secondary) }
            }
            ForEach(Self.groups, id: \.0) { kind, title in
                let items = p.items.filter { $0.kind == kind }
                if !items.isEmpty {
                    Section(title) {
                        ForEach(items) { item in row(item) }
                    }
                }
            }
            Section {
                HStack {
                    Text("Counted as pay").fontWeight(.semibold)
                    Spacer()
                    Text(Money.whole(p.total)).fontWeight(.semibold).monospacedDigit()
                }
            } footer: {
                if let note { Text(note) }
            }
        }
    }

    private func row(_ item: PayScreen.Item) -> some View {
        Toggle(isOn: Binding(get: { item.counted }, set: { on in Task { await set(item, on) } })) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.name).lineLimit(1)
                    Text("\(Day.short(item.date)) · \(item.account)").font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer()
                Text(Money.whole(item.amount)).monospacedDigit()
            }
        }
        .accessibilityLabel("\(item.name), \(Money.whole(item.amount)), \(Day.short(item.date)), counts as pay")
    }

    private func set(_ item: PayScreen.Item, _ on: Bool) async {
        do {
            _ = try await api.send("PUT", "/api/phone/pay", body: PayAnswer(month: p.month, id: item.id, counted: on), as: PayScreen.self)
            note = nil
        } catch {
            note = error.localizedDescription
        }
    }
}
