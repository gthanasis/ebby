import SwiftUI

/// The one number at the top of every screen, with what it's about above it and one sentence under it.
struct Hero: View {
    let caption: String
    let number: String
    var tint: Color = .primary
    var sentence: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(caption)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.secondary)
            Text(number)
                .font(.system(size: 52, weight: .semibold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(tint)
                .minimumScaleFactor(0.5)
                .lineLimit(1)
                .contentTransition(.numericText())
            if let sentence {
                Text(sentence)
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// Spent against a budget, with a mark where the spending should be by today. Past the budget it fills and stops:
/// the words say by how much.
struct BudgetBar: View {
    let spent: Double
    let budget: Double
    /// 0…1: how far through the month today is.
    let today: Double

    var body: some View {
        GeometryReader { g in
            let w = g.size.width
            let share = budget > 0 ? min(1, spent / budget) : 1
            ZStack(alignment: .leading) {
                Capsule().fill(.quaternary)
                Capsule().fill(spent > budget ? Color.red : Color.accentColor).frame(width: max(8, w * share))
                Rectangle().fill(.primary.opacity(0.6)).frame(width: 2, height: 14).offset(x: min(w - 2, w * today))
            }
        }
        .frame(height: 10)
        .accessibilityLabel("Spent \(Money.whole(spent)) of \(Money.whole(budget))")
    }
}

/// A category's icon in a tinted circle.
struct CategoryIcon: View {
    let category: Category
    var body: some View {
        Image(systemName: category.symbol)
            .font(.system(size: 15, weight: .medium))
            .foregroundStyle(Color.accentColor)
            .frame(width: 32, height: 32)
            .background(Color.accentColor.opacity(0.12), in: Circle())
    }
}

/// A row with a title, an optional line under it, and an amount on the right.
struct AmountRow: View {
    let title: String
    var detail: String? = nil
    var detailTint: Color = .secondary
    let amount: String
    var amountTint: Color = .primary

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).lineLimit(1)
                if let detail { Text(detail).font(.subheadline).foregroundStyle(detailTint) }
            }
            Spacer(minLength: 12)
            Text(amount).monospacedDigit().foregroundStyle(amountTint)
        }
    }
}

/// Loads a screen's one read, shows it, and loads it again on pull and after any write.
struct Screen<Value: Sendable, Content: View>: View {
    @Environment(API.self) private var api
    let load: (API) async throws -> Value
    @ViewBuilder let content: (Value) -> Content
    @State private var value: Value?
    @State private var error: String?

    var body: some View {
        Group {
            if let value {
                content(value)
            } else if let error {
                ContentUnavailableView {
                    Label("Can't load this", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(error)
                } actions: {
                    Button("Try again") { Task { await reload() } }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task(id: api.version) { await reload() }
        .refreshable { await reload() }
    }

    private func reload() async {
        do {
            let v = try await load(api)
            withAnimation(.snappy) { value = v; error = nil }
        } catch is CancellationError {
        } catch {
            if value == nil { self.error = error.localizedDescription }
        }
    }
}
