import SwiftUI
import WidgetKit

/// What can be spent a day until payday, on the Home and Lock Screens: the Month screen's top card, at a glance.
@main
struct EbbyWidgets: WidgetBundle {
    var body: some Widget { DayWidget() }
}

struct DayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "day", provider: DayProvider()) { entry in
            DayView(entry: entry).containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("A day's spending")
        .description("What you can spend each day until payday.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline, .accessoryCircular])
    }
}

/// The few numbers of GET /api/phone/month the widget shows.
struct Month: Decodable {
    struct Left: Decodable { let amount, perDay, budget: Double }
    let start, end: String
    let daysLeft: Int
    let left: Left?

    /// Days in this pay month.
    var days: Int {
        guard let a = Day.date(start), let b = Day.date(end) else { return max(1, daysLeft) }
        return max(daysLeft, Int((b.timeIntervalSince(a) / 86_400).rounded()))
    }
}

struct DayEntry: TimelineEntry {
    enum State { case month(Month), signedOut, noPay, offline }
    let date: Date
    let state: State

    static let sample = DayEntry(date: .now, state: .month(Month(start: "2026-12-25", end: "2027-01-25", daysLeft: 20,
        left: .init(amount: 840, perDay: 42, budget: 1240))))
}

struct DayProvider: TimelineProvider {
    func placeholder(in context: Context) -> DayEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (DayEntry) -> Void) {
        if context.isPreview { return completion(.sample) }
        Task { completion(await Self.load()) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<DayEntry>) -> Void) {
        // Hourly: new spending shows within the hour, and a new day's allowance soon after midnight.
        Task {
            let entry = await Self.load()
            completion(Timeline(entries: [entry], policy: .after(.now.addingTimeInterval(3600))))
        }
    }

    static func load() async -> DayEntry {
        let base = Shared.base(Shared.server)
        guard let url = URL(string: base + "/api/phone/month"), !base.isEmpty else { return DayEntry(date: .now, state: .signedOut) }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        if let token = Keychain.token(for: base) { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        request.setValue(base, forHTTPHeaderField: "Origin")
        guard let (data, response) = try? await URLSession.shared.data(for: request), let http = response as? HTTPURLResponse else {
            return DayEntry(date: .now, state: .offline)
        }
        if http.statusCode == 401 { return DayEntry(date: .now, state: .signedOut) }
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        guard http.statusCode == 200, let month = try? decoder.decode(Month.self, from: data) else {
            return DayEntry(date: .now, state: .offline)
        }
        return DayEntry(date: .now, state: month.left == nil ? .noPay : .month(month))
    }
}

struct DayView: View {
    @Environment(\.widgetFamily) private var family
    let entry: DayEntry

    var body: some View {
        switch entry.state {
        case .month(let m): month(m)
        case .signedOut: note("Open ebby to sign in")
        case .noPay: note("Set up your pay in ebby")
        case .offline: note("Can't reach ebby")
        }
    }

    @ViewBuilder private func month(_ m: Month) -> some View {
        let left = m.left!
        let over = left.amount < 0
        let perDay = Money.whole(left.perDay)
        let days = m.daysLeft == 1 ? "today" : "\(m.daysLeft) days"
        switch family {
        case .accessoryInline:
            Text(over ? "Over by \(Money.whole(-left.amount))" : "\(perDay) a day · \(days)").privacySensitive()
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 0) {
                Text(over ? "Over budget" : "\(perDay) a day").font(.headline).privacySensitive()
                Text(over ? "by \(Money.whole(-left.amount))" : "for \(days)").font(.caption).foregroundStyle(.secondary).privacySensitive()
                Text("\(Money.whole(max(0, left.amount))) left").font(.caption).foregroundStyle(.secondary).privacySensitive()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        case .accessoryCircular:
            Gauge(value: Double(m.days - m.daysLeft), in: 0...Double(m.days)) {
                Text("day")
            } currentValueLabel: {
                Text(over ? "−" : "\(Int(left.perDay.rounded()))").privacySensitive()
            }
            .gaugeStyle(.accessoryCircularCapacity)
        case .systemMedium:
            HStack(alignment: .center, spacing: 16) {
                allowance(m, left: left, over: over)
                Dots(days: m.days, gone: m.days - m.daysLeft, over: over)
                    .frame(width: 120)
            }
        default:
            allowance(m, left: left, over: over)
        }
    }

    private func allowance(_ m: Month, left: Month.Left, over: Bool) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(over ? "Over budget" : "You can spend").font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
            Spacer(minLength: 0)
            Text(Money.whole(over ? -left.amount : left.perDay))
                .font(.system(size: 40, weight: .semibold, design: .rounded))
                .foregroundStyle(over ? Color.red : Color("AccentColor"))
                .minimumScaleFactor(0.5).lineLimit(1)
                .privacySensitive()
            Text(over ? "over this month" : "a day").font(.headline)
            Spacer(minLength: 0)
            Text(over ? "Payday in \(m.daysLeft == 1 ? "a day" : "\(m.daysLeft) days")"
                      : "\(Money.whole(left.amount)) left · \(m.daysLeft == 1 ? "today" : "\(m.daysLeft) days")")
                .font(.caption).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.8)
                .privacySensitive()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func note(_ text: String) -> some View {
        Text(text).font(family == .accessoryInline ? .body : .footnote).foregroundStyle(.secondary)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// The pay month as a little calendar: a mark a day, the days gone filled, today outlined.
struct Dots: View {
    let days: Int
    let gone: Int
    let over: Bool

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 7), spacing: 4) {
            ForEach(0..<days, id: \.self) { i in
                RoundedRectangle(cornerRadius: 3)
                    .fill(i < gone ? (over ? Color.red : Color("AccentColor")) : Color.secondary.opacity(0.2))
                    .overlay { if i == gone { RoundedRectangle(cornerRadius: 3).stroke(Color("AccentColor"), lineWidth: 1.5) } }
                    .aspectRatio(1, contentMode: .fit)
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Day \(gone + 1) of \(days)")
    }
}

#Preview(as: .systemSmall) { DayWidget() } timeline: { DayEntry.sample }
#Preview(as: .systemMedium) { DayWidget() } timeline: { DayEntry.sample }
