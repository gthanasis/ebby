import Foundation

// The server's shapes for the phone, as server/src/modules/phone/schemas.ts declares them. EbbyTests decodes the
// server's own snapshots with these, so a change on one side shows up on the other.

struct Category: Codable, Hashable, Identifiable {
    let id: String
    let label: String
    let symbol: String
}

struct CategoryTotal: Codable, Hashable, Identifiable {
    let category: Category
    let amount: Double
    let count: Int
    let usual: Double
    var id: String { category.id }
}

struct MonthScreen: Codable, Hashable {
    struct Left: Codable, Hashable { let amount, perDay, budget, spent, projected: Double }
    struct Bills: Codable, Hashable { let left: Double; let paidCount, toComeCount: Int }
    struct Kept: Codable, Hashable { let soFar: Double; let headingFor, goal: Double? }

    let month, start, end, today: String
    let daysLeft: Int
    let left: Left?
    let spent: Double
    let bills: Bills
    let subscriptions: Bills
    let kept: Kept
    let questions: Int
    let watch: [CategoryTotal]
    let oneOffs: [OneOff]
    let updatedAt: String?
    let accounts: Int
}

struct Bill: Codable, Hashable, Identifiable {
    enum Status: String, Codable { case paid, toCome = "to_come", late, setAside = "set_aside" }
    let id: Int
    let name: String
    let status: Status
    /// A subscription or membership someone chose, not a bill they must pay.
    let chosen: Bool
    let amount, usual: Double
    let overUsual: Bool
    let paidOn, dueOn: String?
    let usualDay: Int?
    let everyMonths: Int
    let setAside, nextAmount: Double?
    let nextDate: String?
}

struct BillsScreen: Codable, Hashable {
    struct Suggested: Codable, Hashable, Identifiable { let name: String; let monthly: Double; let chosen: Bool; let question: String; var id: String { question } }
    let month: String
    let left: Double
    let paidCount, toComeCount: Int
    let subscriptions: MonthScreen.Bills
    let items: [Bill]
    let suggested: [Suggested]
}

struct SpendingScreen: Codable, Hashable {
    let month, start, end: String
    let partial: Bool
    let total: Double
    let count: Int
    let usual, bills: Double
    let categories: [CategoryTotal]
    let prevMonth, nextMonth: String?
}

struct Payment: Codable, Hashable, Identifiable {
    let id, date, name: String
    /// Money out is positive, money in negative.
    let amount: Double
    let category: Category
}

struct CategoryScreen: Codable, Hashable {
    struct Payee: Codable, Hashable, Identifiable { let name: String; let amount: Double; let count: Int; var id: String { name } }
    let month: String
    let category: Category
    let total: Double
    let count: Int
    let usual: Double
    /// What the plan gives the category this month: automatic unless budgetSet.
    let budget: Double?
    let budgetSet, canBudget: Bool
    let payees: [Payee]
    let payments: [Payment]
}

struct NewBudget: Encodable, Hashable {
    let category: String
    let amount: Double?
    /// null, not left out: null gives the category back to the automatic split.
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(category, forKey: .category)
        try c.encode(amount, forKey: .amount)
    }
    private enum CodingKeys: String, CodingKey { case category, amount }
}

struct NewKeep: Encodable, Hashable { let keep: Double }

struct KeptScreen: Codable, Hashable {
    struct Month: Codable, Hashable, Identifiable {
        let month, start, end: String
        let partial: Bool
        let kept: Double
        let projected: Double?
        /// Left out of the total and average by hand. Nil from a server older than the switch.
        let leftOut: Bool?
        var id: String { month }
    }
    let goal: Double?
    let total: Double
    let average: Double?
    let finished: Int
    let months: [Month]
}

struct Statement: Codable, Hashable {
    let month, start, end: String
    let partial: Bool
    let pay, bills, spending, kept: Double
    let projected, goal: Double?
    /// One-offs savings paid for: spending, but in no line here.
    let fromSavings: Double
    /// Left out of Kept's total and average by hand. Nil from a server older than the switch.
    let leftOut: Bool?
}

/// Everything that came in during a pay month, and whether each counts as pay: GET /api/phone/pay.
struct PayScreen: Codable, Hashable {
    struct Item: Codable, Hashable, Identifiable {
        let id, date, name, account: String
        let amount: Double
        /// "income", "transfer" or "other".
        let kind: String
        let counted: Bool
    }
    let month, start, end: String
    let total: Double
    let items: [Item]
}

struct PayAnswer: Encodable { let month, id: String; let counted: Bool }
struct LeftOutAnswer: Encodable { let month: String; let leftOut: Bool }
struct AsPayAnswer: Encodable { let id: String; let asPay: Bool }

/// A big payment the month's budget leaves out. Still spending in its category.
struct OneOff: Codable, Hashable, Identifiable {
    let id, date, name: String
    let amount: Double
    let category: Category
    /// "savings" or "pay".
    let paidFrom: String
}

struct Question: Codable, Hashable, Identifiable {
    /// hint: what this answer changes, shown under it.
    struct Choice: Codable, Hashable, Identifiable { let id, label: String; let primary: Bool; let hint: String? }
    let id, kind, title, detail: String
    let amount: Double
    /// A question about one payment: whom it went to, and the day.
    let payee, date: String?
    let choices: [Choice]
}

struct Questions: Codable, Hashable { let items: [Question] }

/// A payee the sorting agent moved by itself, and why: GET /api/assistant/sorted, shared with the web.
struct AgentSorted: Codable, Hashable, Identifiable {
    let service, category, reason, at: String
    var id: String { service }
}
struct AgentSortedList: Codable, Hashable { let items: [AgentSorted] }
struct UndoSorted: Encodable { let service: String }

struct SearchResults: Codable, Hashable {
    let q: String
    let items: [Payment]
    let more: Bool
}

/// One payment's sheet: GET /api/payment, shared with the web.
struct PaymentDetail: Codable, Hashable {
    struct Account: Codable, Hashable { let bank: String?; let name: String; let last4: String? }
    struct Cost: Codable, Hashable, Identifiable { let id: Int; let name: String }
    let id, date, name, category, description, status: String
    let merchant: String?
    let amount: Double
    let account: Account
    let commitment: String?
    let commitmentId: Int?
    let costs: [Cost]
    /// "savings", "pay", "no", or nil until said.
    let oneOff: String?
    /// Money in: whether it counts as pay. Nil for money out.
    let countsAsPay: Bool?
}

struct OneOffAnswer: Codable, Hashable { let id: String; let oneOff: String }

struct CategoryMove: Codable, Hashable { let others: Int }

struct Answer: Encodable { let id, choice: String }
struct NewCategory: Encodable { let category: String; let allFromMerchant: Bool }

// MARK: - The ebby tab: GET /api/assistant, shared with the web

/// One thing in the conversation with ebby.
enum ChatItem: Decodable, Hashable {
    /// What you wrote.
    case me(String)
    /// What ebby answered.
    case bot(String)
    /// A line about a change you confirmed or cancelled.
    case note(String)
    /// A change ebby drafted, waiting for Do it (or done, cancelled, expired).
    case action(ChatAction)
    /// What ebby did on its own after a bank sync.
    case post(ChatPost)

    private enum Keys: String, CodingKey { case type, text }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        switch try c.decode(String.self, forKey: .type) {
        case "me": self = .me(try c.decode(String.self, forKey: .text))
        case "bot": self = .bot(try c.decode(String.self, forKey: .text))
        case "action": self = .action(try ChatAction(from: decoder))
        case "post": self = .post(try ChatPost(from: decoder))
        default: self = .note((try? c.decode(String.self, forKey: .text)) ?? "")
        }
    }
}

struct ChatAction: Decodable, Hashable {
    let id: Int
    let kind, summary, status: String
    let detail: String?
}

struct ChatPost: Decodable, Hashable {
    struct Sorted: Decodable, Hashable, Identifiable {
        let service, category, label: String
        let undone: Bool
        var id: String { service }
    }
    struct Check: Decodable, Hashable { let title: String; let detail: String? }
    let at, headline, text: String
    let sorted: [Sorted]
    let checks: [Check]
}

struct Chat: Decodable, Hashable {
    let conversation: Int
    let items: [ChatItem]
    var ai: Bool? = nil
}

/// One event of POST /api/assistant/chat/stream.
struct ChatEvent: Decodable {
    let type: String
    let text: String?
    let items: [ChatItem]?
}

struct ChatIn: Encodable { let text: String }
struct NoBody: Encodable {}

/// One thing ebby remembers. source "learned": from your answers and undos; the rest you told it.
struct MemoryLine: Decodable, Hashable, Identifiable {
    let id: Int
    let text, source: String
    let service: String?
}
struct MemoryIn: Encodable { let text: String; let service: String? }
