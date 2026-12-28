import Foundation

/// Euros as a person reads them. Whole euros for totals, cents for single payments; a real minus sign.
enum Money {
    static func whole(_ value: Double) -> String { format(value, cents: false) }
    static func cents(_ value: Double) -> String { format(value, cents: true) }
    /// "+€2,400" or "−€419": for the lines of a statement.
    static func signed(_ value: Double) -> String {
        if abs(value) < 0.5 { return format(0, cents: false) }
        return (value < 0 ? "−" : "+") + format(abs(value), cents: false)
    }

    private static func format(_ value: Double, cents: Bool) -> String {
        let style = FloatingPointFormatStyle<Double>.Currency(code: "EUR").precision(.fractionLength(cents ? 2 : 0))
        let rounded = cents ? value : value.rounded()
        let text = abs(rounded).formatted(style)
        return rounded < -0.005 ? "−" + text : text
    }
}

/// The server's dates are plain days ("2026-12-20") and pay months ("2026-12"). Read and written in UTC so a day
/// never moves with the phone's time zone.
enum Day {
    private static let utc = TimeZone(identifier: "UTC")!
    private static let parser: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = utc
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    static func date(_ day: String) -> Date? { parser.date(from: String(day.prefix(10))) }

    /// The day before: a pay month's end is the next one's first day.
    static func before(_ day: String) -> String {
        guard let d = date(day) else { return day }
        return parser.string(from: d.addingTimeInterval(-86_400))
    }

    /// "20 Dec"
    static func short(_ day: String) -> String {
        guard let d = date(day) else { return day }
        var style = Date.FormatStyle(timeZone: utc).day().month(.abbreviated)
        style.locale = .current
        return d.formatted(style)
    }

    /// "Sunday 20 Dec"
    static func long(_ day: String) -> String {
        guard let d = date(day) else { return day }
        return d.formatted(Date.FormatStyle(timeZone: utc).weekday(.wide).day().month(.abbreviated))
    }

    /// "December", or "December 2025" for another year than this one. A pay month is named for the month it ends in.
    static func month(_ key: String, short: Bool = false) -> String {
        guard let d = date(key + "-01") else { return key }
        let sameYear = Calendar.current.component(.year, from: .now) == Int(key.prefix(4))
        var style = Date.FormatStyle(timeZone: utc).month(short ? .abbreviated : .wide)
        if !sameYear && !short { style = style.year() }
        return d.formatted(style)
    }

    /// "the 6th"
    static func ordinal(_ day: Int) -> String {
        let f = NumberFormatter()
        f.numberStyle = .ordinal
        return "the " + (f.string(from: NSNumber(value: day)) ?? "\(day)")
    }

    /// "Updated 16:51", "Updated yesterday", from an ISO time.
    static func updated(_ iso: String?) -> String? {
        guard let iso, let d = ISO8601DateFormatter().date(from: iso) else { return nil }
        if Calendar.current.isDateInToday(d) { return "Updated \(d.formatted(date: .omitted, time: .shortened))" }
        return "Updated \(d.formatted(.relative(presentation: .named)))"
    }
}
