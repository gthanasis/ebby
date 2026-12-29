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

/// One mark per day of the pay month: the days gone filled, today outlined.
struct DayDots: View {
    /// Days in the pay month, and how many of them have gone (today not among them).
    let days: Int
    let gone: Int
    var over = false

    var body: some View {
        HStack(spacing: 3) {
            ForEach(0..<days, id: \.self) { i in
                RoundedRectangle(cornerRadius: 2)
                    .fill(i < gone ? (over ? Color.red : Color.accentColor) : Color.secondary.opacity(0.2))
                    .overlay { if i == gone { RoundedRectangle(cornerRadius: 2).stroke(Color.accentColor, lineWidth: 1.5) } }
                    .frame(height: 8)
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Day \(gone + 1) of \(days)")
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
